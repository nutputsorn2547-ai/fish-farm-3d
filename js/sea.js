// 🌊 ทะเลของฉัน — the whole game is one sea with a food chain:
// 🌿 herbivores (algae · scattered food · carrion) → 🐟 small carnivores → 🦈 large carnivores.
// Fish get hungry, hunt or graze, breed when well fed, starve or grow old. The player keeps the chain in balance.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { $, rand, clamp, lerp, PART_TH, pickName, makeCanvas, ctx2, loadImg, readLabels, labelsToCanvas, makeFD, normalizeFish, breedData, genSampleFish, hueShift, fdComposite,
  uiAlert, uiConfirm, uiPrompt, drawSizeCompare, fmtLen, ROLES, sliderFromLen, lenFromSlider } from './util.js';
import { buildRig, deformRig, cloneRig } from './rig.js';
import './music.js';
import { kvGet, kvSet, kvDel } from './store.js';
import { initEditor } from './editor.js';
import { initExtras } from './extras.js';
import { initAquarium } from './aquarium.js';
import { initAR } from './ar.js?v=20261216m';
import { openSculpt } from './sculpt.js';

const MAX = 500, BOUND = 55, DAY_S = 150, MAX_PATCH = 60;
const FRU = new THREE.Frustum(), PM4 = new THREE.Matrix4(), SPH = new THREE.Sphere(); let frFrame = -1;
const SPEEDS = [0, 1, 2, 4];
const SP_COLORS = ['#ff8a3d', '#4fd1ff', '#ff6fae', '#7ad83b', '#ffd23d', '#a98bff', '#26c6da', '#ff5c5c', '#c0a080'];
const STATE_TH = { wander: 'ว่ายเล่น', graze: '🌿 หาอาหาร', hunt: '🎯 กำลังล่า', flee: '💨 หนีผู้ล่า', hide: '🪸 ซ่อนตัว', rest: '😮‍💨 พักหลังล่า', sleep: '😴 นอนหลับ', dash: '🏃 ว่ายเร็ว', swim: '🏊 ว่ายน้ำ', idle: '🫧 ลอยตัว', mate: '💞 กำลังผสมพันธุ์', eggs: '🥚 แอบกินไข่', guard: '🛡️ เฝ้ารัง' };
// 🌙 night: about 19:12 → 05:30. Plant-eaters sleep in the reef, meat-eaters get hungrier
const isNight = () => { const t = S.day % 1; return t < .23 || t > .8; };
const dayK = () => clamp((Math.sin(((S.day % 1) - .25)*Math.PI*2) + .3)/.8, 0, 1);
// 🎮 play mode: the player is one fish (P.f); kids = its young (motherId/fatherId), who follow it and grow faster near it
const P = { f: null, stam: 100, sleep: false, sprint: false, run: false, up: 0, joy: { x: 0, y: 0 }, callT: 0, hint: '', hintT: 0, hudT: 0, zzT: 0, tgt: null, auto: false, chaseT: 0 };
const myKid = (o, par = P.f) => !!par && o !== par && (o.motherId === par.id || o.fatherId === par.id);
const guarded = o => !!P.f && !P.sleep && !o.adult && myKid(o) && o.pos.distanceTo(P.f.pos) < 8 + P.f.cur*2;   // a parent that is awake keeps hunters off its young
const HIDE_CHANCE = { herb: .6, small: .5 };   // chance to reach a hiding place when a hunter comes
const PREY = { herb: null, small: 'herb', big: 'small' }, HUNTER = { herb: 'small', small: 'big', big: null };
const seabed = (x, z) => -45 + 4*Math.sin(x*.03)*Math.cos(z*.035) + 2*Math.sin(x*.09 + z*.07) + Math.cos(x*.17 - z*.13);

// coral reefs (and thick algae beds for herbivores) are hiding places from predators
// 🎬 the viewing spot: a reef close to the start where fish keep passing by and like to lay their eggs
const WATCH = { x: 18, z: 8, r: 9 };
const REEFS = [[18, 8], [-28, -18], [40, 34], [-8, 48], [60, -12], [-58, 10], [-40, 38], [10, -38], [46, -40]];
const S = { day: .3, speed: 1, nextId: 1, nextSp: 1, nextPatch: 1, log: [], creative: false, streak: 0, labels: true };
const species = [], fishes = [], items = [], patches = [], clutches = [];
const archive = new Map();
let sel = null, follow = false, tool = null, noSave = false, frame = 0, Tm = 0, bal = { score: 0, issues: [], H: 0, Sm: 0, B: 0, algae: 1 };
const dayNum = () => Math.floor(S.day) + 1;
const spById = id => species.find(s => s.id === id);
const spKey = ids => [...ids].sort((a, b) => a - b).join();
const spName = ids => ids && ids.length ? (ids.length > 1 && S.hybNames?.[spKey(ids)]) || ids.map(id => spById(id)?.name ?? '(ไม่ทราบ)').join(' × ') : 'ไม่ระบุ';
// 🍽️ what a fish eats: its diet (role), or two diets for a cross between diets (e.g. 🦈/🐟 hunts like both)
const dietOf = f => f.diet && f.diet.length ? f.diet : [f.role];
const eats = (f, k) => dietOf(f).includes(k);
const dietIco = f => dietOf(f).map(k => ROLES[k].ico).join('');
const dietLabel = d => d.map(k => ROLES[k].ico + ' ' + ROLES[k].short).join(' / ');
// pure × pure of two diets → eats both · mixed × one-diet → leans to the one-diet side · mixed × mixed → like the mother
function childDiet(mom, dad){ const a = dietOf(mom), b = dietOf(dad);
  const d = a.length === 1 && b.length === 1 ? [...new Set([a[0], b[0]])] : a.length === 1 ? a : b.length === 1 ? b : a;
  return d.length === 1 && d[0] === mom.role ? null : d; }
// 🧪 the first time a new cross appears, the player names it
const hybAsked = new Set();
async function nameHybrid(ids){ const key = spKey(ids); if (ids.length < 2 || S.hybNames?.[key] || hybAsked.has(key)) return; hybAsked.add(key);
  const def = ids.map(id => spById(id)?.name ?? '?').join(' × '), n = await uiPrompt(`🧪 เกิดพันธุ์ผสมใหม่ครั้งแรก!\n${def}\n\nตั้งชื่อสายพันธุ์ใหม่นี้:`, def);
  (S.hybNames = S.hybNames || {})[key] = (n && n.trim().slice(0, 30)) || def;
  log(`🧪 ตั้งชื่อพันธุ์ผสมใหม่: ${S.hybNames[key]} (${def})`); toast(`🧪 พันธุ์ใหม่ <b>${esc(S.hybNames[key])}</b>`); renderList(); renderInfo(); save(); }
// eggs per clutch: set per species in 📘 สายพันธุ์, otherwise the default of its diet; hybrids take the average
function spBrood(id, role){ const s = spById(id), d = ROLES[role].brood; return s && s.broodMin ? [s.broodMin, Math.max(s.broodMin, s.broodMax || s.broodMin)] : d; }
// 👩 the mother's line: a cross lays eggs (how many, how often) like the species of its mother's side, passed down mother to daughter
function momLine(f){ if (f.eggSp != null && spById(f.eggSp)) return f.eggSp; if (f.species.length === 1) return f.species[0];
  const m = f.motherId != null && (fishes.find(o => o.id === f.motherId) || archive.get(f.motherId)); return m && m.species?.length === 1 ? m.species[0] : f.species[0]; }
function broodRange(mom){ const id = momLine(mom); return id != null ? spBrood(id, mom.role) : ROLES[mom.role].brood; }
// 💞 how many times a fish of this species may breed in its life (set in 📘 สายพันธุ์; none = as often as its diet allows).
//    The wait between broods is spread over its adult life, so N times really means N times before it grows old
function breedLimit(f){ const id = momLine(f); return (id != null && spById(id)?.breedTimes) || 0; }
function breedCool(f){ const n = breedLimit(f); return n ? Math.max(.15, (f.life - f.R.adult)*.9/n) : f.R.cool; }
const canBreedMore = f => { if (f.sterile) return false; const n = breedLimit(f); return !n || (f.broods || 0) < n; };
// 🚫 a hybrid (more than one species in its blood) is born sterile half the time
const STERILE = .5, rollSterile = sp => sp.length > 1 && Math.random() < sterileP(sp);
// the cross's own setting (📘 พันธุ์ผสม), else the average of its parent species' settings, else 50%
function sterileP(sp){ const o = S.hybSterile?.[spKey(sp)]; if (o != null) return o/100;
  const v = sp.map(id => spById(id)?.hybSterile).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0)/v.length/100 : STERILE; }
function newSpecies(name){ const s = { id: S.nextSp++, name, color: SP_COLORS[(S.nextSp - 2) % SP_COLORS.length] }; species.push(s); return s; }
const gsym = g => g === 'm' ? '<span class="m">♂</span>' : '<span class="f">♀</span>';

/* ===================== messages ===================== */
function log(text){ S.log.unshift({ d: dayNum(), t: text }); if (S.log.length > 80) S.log.pop(); renderLog(); }
function toast(html, action, ms = 6000){
  const el = document.createElement('div'); el.className = 'toast'; el.innerHTML = `<span>${html}</span>`;
  if (action){ const b = document.createElement('button'); b.textContent = action.label; b.onclick = () => { action.fn(); el.remove(); }; el.appendChild(b); }
  $('toasts').appendChild(el); while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => el.remove(), ms);
}
function renderLog(){ if ($('logBox').style.display !== 'block') return; $('logBox').innerHTML = '<b>📜 บันทึกเหตุการณ์</b>' + S.log.map(l => `<div><span class="muted">วัน ${l.d}</span> ${l.t}</div>`).join(''); }

/* ===================== scene ===================== */
const R = new THREE.WebGLRenderer({ canvas: $('c3d'), antialias: true, preserveDrawingBuffer: false });
R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.1;
R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setSize(innerWidth, innerHeight);
const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x0e5a8a, .016); scene.background = scene.fog.color.clone();
const cam = new THREE.PerspectiveCamera(55, innerWidth/innerHeight, .05, 500); cam.position.set(0, -20, 40);
const ctl = new OrbitControls(cam, R.domElement); ctl.target.set(0, -30, 0); ctl.enableDamping = true; ctl.minDistance = .6; ctl.maxDistance = 120; ctl.update();
const hemi = new THREE.HemisphereLight(0xa8ecff, 0x1b3a48, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3dc, 1.7); sun.position.set(30, 80, 20); scene.add(sun);
const causU = { value: 0 };
let seabedMesh, surf, snow;
const rays = [];
{
  const g = new THREE.PlaneGeometry(300, 300, 150, 150); g.rotateX(-Math.PI/2);
  const p = g.attributes.position, col = new Float32Array(p.count*3), c = new THREE.Color(), sandA = new THREE.Color('#d9c48f'), sandB = new THREE.Color('#7a7258');
  for (let i = 0; i < p.count; i++){ const y = seabed(p.getX(i), p.getZ(i)); p.setY(i, y); c.copy(sandB).lerp(sandA, clamp((y + 51)/10, 0, 1)).multiplyScalar(.9 + Math.random()*.15); col.set([c.r, c.g, c.b], i*3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const sm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  sm.onBeforeCompile = s => {
    s.uniforms.uTime = causU;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix*vec4(transformed,1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWP; uniform float uTime;
float caustic(vec2 p,float t){ vec2 q=p*1.3; float c=0.; for(int i=0;i<3;i++){ float fi=float(i); q=vec2(q.x+sin(q.y*1.9+t*.6+fi)*.5, q.y+cos(q.x*1.7-t*.5+fi*1.3)*.5); c+=pow(.5+.5*sin(q.x*2.2)*sin(q.y*2.2),5.); } return c; }`)
      .replace('#include <dithering_fragment>', 'gl_FragColor.rgb += vec3(.55,.85,1.)*caustic(vWP.xz*.25,uTime)*.25;\n#include <dithering_fragment>');
  };
  seabedMesh = new THREE.Mesh(g, sm); scene.add(seabedMesh);
  const sg = new THREE.PlaneGeometry(300, 300, 48, 48); sg.rotateX(-Math.PI/2);
  surf = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: 0xa6e9ff, emissive: 0x4ab0e0, emissiveIntensity: .55, transparent: true, opacity: .6, side: THREE.DoubleSide, depthWrite: false, roughness: .2 }));
  scene.add(surf);
  for (let i = 0; i < 8; i++){
    const m = new THREE.Mesh(new THREE.ConeGeometry(rand(6, 11), 80, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xc8f2ff, transparent: true, opacity: .04, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.userData.off = new THREE.Vector3(rand(-45, 45), -40, rand(-45, 45)); m.rotation.z = rand(-.25, .25); m.userData.ph = rand(0, 6); scene.add(m); rays.push(m);
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Sv = new THREE.Vector3(), Pv = new THREE.Vector3(), E = new THREE.Euler();
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x6d7378, roughness: 1, flatShading: true }), 90);
  for (let i = 0; i < 90; i++){ const x = rand(-130, 130), z = rand(-130, 130), s = rand(.8, 4.5); Pv.set(x, seabed(x, z) + s*.2, z); Q.setFromEuler(E.set(rand(0, 3), rand(0, 3), rand(0, 3))); Sv.set(s, s*rand(.5, .9), s*rand(.7, 1.2)); M.compose(Pv, Q, Sv); rocks.setMatrixAt(i, M); rocks.setColorAt(i, new THREE.Color().setHSL(rand(.05, .6), .08, rand(.3, .5))); }
  scene.add(rocks);
  const reefs = REEFS;
  // 🪸 tube coral: clusters of upright cylinders of different heights, plus finger cones
  const tubeG = new THREE.CylinderGeometry(.2, .26, 1, 9); tubeG.translate(0, .5, 0);
  const NT = 900, tubes = new THREE.InstancedMesh(tubeG, new THREE.MeshStandardMaterial({ roughness: .65 }), NT); let ti = 0;
  for (const [rx, rz] of reefs) for (let k = 0; k < 8 && ti < NT; k++){
    const cx = rx + rand(-9, 9), cz = rz + rand(-9, 9), hue = rand(0, 1), n = 5 + Math.floor(Math.random()*8), w = rand(.7, 1.6);
    for (let j = 0; j < n && ti < NT; j++, ti++){ const a = rand(0, 6.3), r = Math.sqrt(Math.random())*w, x = cx + Math.cos(a)*r, z = cz + Math.sin(a)*r, th = rand(.7, 1.5)*w, h = rand(.8, 3.6)*(1.2 - r/w*.5);
      Pv.set(x, seabed(x, z) - .1, z); Q.setFromEuler(E.set(rand(-.18, .18), rand(0, 6), rand(-.18, .18))); Sv.set(th, h, th); M.compose(Pv, Q, Sv); tubes.setMatrixAt(ti, M);
      tubes.setColorAt(ti, new THREE.Color().setHSL((hue + rand(-.04, .04) + 1) % 1, rand(.55, .8), rand(.45, .62))); } }
  tubes.count = ti;
  const fingers = new THREE.InstancedMesh(new THREE.ConeGeometry(.3, 2, 7), new THREE.MeshStandardMaterial({ roughness: .6 }), 300);
  const place = (im, i, s, sy, lift) => { const [rx, rz] = reefs[i % reefs.length], x = rx + rand(-10, 10), z = rz + rand(-10, 10); Pv.set(x, seabed(x, z) + lift*s, z); Q.setFromEuler(E.set(rand(-.3, .3), rand(0, 6), rand(-.3, .3))); Sv.set(s, s*sy, s); M.compose(Pv, Q, Sv); im.setMatrixAt(i, M); im.setColorAt(i, new THREE.Color().setHSL(rand(0, 1), rand(.55, .85), rand(.45, .65))); };
  for (let i = 0; i < 300; i++) place(fingers, i, rand(.4, 1.1), 1, 1);
  scene.add(tubes, fingers);
  const N = 2400, sp = new Float32Array(N*3); for (let i = 0; i < N*3; i++) sp[i] = rand(-30, 30);
  const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  snow = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: 0xe6f7ff, size: .07, transparent: true, opacity: .55, depthWrite: false })); snow.frustumCulled = false; scene.add(snow);
}

/* ===================== 🌱 algae patches (food at the base of the chain) ===================== */
const KPP = 26, kelpG = new THREE.PlaneGeometry(1, 1, 1, 12); kelpG.translate(0, .5, 0);
const kelpMat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: .8 });
kelpMat.onBeforeCompile = s => { s.uniforms.uTime = causU;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
float hh = position.y; vec4 ip = instanceMatrix*vec4(0.,0.,0.,1.);
transformed.x += sin(uTime*.6 + ip.x*.13 + ip.z*.09 + hh*2.4)*hh*hh*.9;
transformed.z += cos(uTime*.45 + ip.z*.17 + hh*1.7)*hh*hh*.7;
transformed.x *= 1.0 - hh*.35;`); };
const kelp = new THREE.InstancedMesh(kelpG, kelpMat, MAX_PATCH*KPP); kelp.count = 0; kelp.frustumCulled = false; scene.add(kelp);
const KCOL = [new THREE.Color('#7a6a3a'), new THREE.Color('#3f9a3a'), new THREE.Color('#2f7a2c')];
function addPatch(x, z, b = 1, id = null){
  const p = { id: id ?? S.nextPatch++, x, z, b, blades: [] };
  for (let i = 0; i < KPP; i++){ const a = rand(0, 6.3), r = Math.sqrt(Math.random())*5; p.blades.push({ x: x + Math.cos(a)*r, z: z + Math.sin(a)*r, h: rand(3, 8), w: rand(.5, 1.1), ry: rand(0, 6.3), shade: Math.random() }); }
  patches.push(p); S.nextPatch = Math.max(S.nextPatch, p.id + 1); kelpVisual(); return p;
}
function kelpVisual(){
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), C = new THREE.Color();
  let k = 0;
  for (const p of patches) for (const bl of p.blades){
    const g = .08 + .92*p.b; V.set(bl.x, seabed(bl.x, bl.z) - .2, bl.z); Q.setFromEuler(E.set(0, bl.ry, 0)); Sc.set(bl.w*(.5 + .5*g), bl.h*g, 1); M.compose(V, Q, Sc); kelp.setMatrixAt(k, M);
    C.copy(KCOL[0]).lerp(bl.shade < .5 ? KCOL[1] : KCOL[2], clamp(p.b*1.6, 0, 1)); kelp.setColorAt(k, C); k++;
  }
  kelp.count = k; kelp.instanceMatrix.needsUpdate = true; if (kelp.instanceColor) kelp.instanceColor.needsUpdate = true;
}

/* ===================== 🪸 coral reefs placed by the player (hiding places) ===================== */
const MAX_CORAL = 12, corals = [];
const coralTubeG = new THREE.CylinderGeometry(.2, .26, 1, 9); coralTubeG.translate(0, .5, 0);
const CG = [coralTubeG, new THREE.ConeGeometry(.3, 2, 7), new THREE.TorusKnotGeometry(.5, .18, 40, 6)];
const CM = ['#ff6f91', '#ff9671', '#ffc75f', '#c34a9c', '#f9f871', '#ff5e5e', '#9b5de5', '#00bbf9', '#f15bb5'].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: .7, side: THREE.DoubleSide }));
function addCoral(x, z){
  const g = new THREE.Group();
  for (let k = 0; k < 5; k++){   // clusters of tubes
    const a0 = rand(0, 6.3), r0 = Math.sqrt(Math.random())*4.5, cx = x + Math.cos(a0)*r0, cz = z + Math.sin(a0)*r0, mat = CM[Math.floor(Math.random()*CM.length)], w = rand(.6, 1.3), n = 5 + Math.floor(Math.random()*6);
    for (let j = 0; j < n; j++){ const a = rand(0, 6.3), r = Math.sqrt(Math.random())*w, px = cx + Math.cos(a)*r, pz = cz + Math.sin(a)*r, th = rand(.7, 1.4)*w, m = new THREE.Mesh(CG[0], mat);
      m.position.set(px, seabed(px, pz) - .1, pz); m.rotation.set(rand(-.18, .18), rand(0, 6), rand(-.18, .18)); m.scale.set(th, rand(.8, 3.2)*(1.2 - r/w*.5), th); g.add(m); } }
  for (let i = 0; i < 8; i++){ const k = i < 6 ? 1 : 2, m = new THREE.Mesh(CG[k], CM[Math.floor(Math.random()*CM.length)]);
    const a = rand(0, 6.3), r = Math.sqrt(Math.random())*5.5, px = x + Math.cos(a)*r, pz = z + Math.sin(a)*r, sc = rand(.5, 1.3);
    m.position.set(px, seabed(px, pz) + (k === 1 ? 1 : .6)*sc, pz); m.rotation.set(rand(-.3, .3), rand(0, 6), rand(-.3, .3)); m.scale.setScalar(sc); g.add(m); }
  scene.add(g); const c = { x, z, g }; corals.push(c); return c;
}
function removeCoral(c){ scene.remove(c.g); corals.splice(corals.indexOf(c), 1); }
/* ===================== 🍤 food pellets & 🦴 carrion on the sea floor ===================== */
const foodG = new THREE.SphereGeometry(.12, 8, 6), foodM = new THREE.MeshStandardMaterial({ color: 0xd2782f, roughness: .7, emissive: 0x401800 });
const carG = new THREE.CapsuleGeometry(.18, .5, 3, 8), carM = new THREE.MeshStandardMaterial({ color: 0x8a7a6a, roughness: 1, transparent: true });
function addItem(type, pos, v, scale = 1){
  const mesh = new THREE.Mesh(type === 'food' ? foodG : carG, type === 'food' ? foodM : carM.clone());
  mesh.scale.setScalar(scale); if (type === 'carrion') mesh.rotation.set(0, rand(0, 6), Math.PI/2);
  mesh.position.copy(pos); scene.add(mesh);
  const it = { type, pos: mesh.position, v, t: 0, mesh, life: type === 'food' ? 1.5 : 2.2 }; items.push(it); return it;
}
function removeItem(it){ const i = items.indexOf(it); if (i >= 0) items.splice(i, 1); scene.remove(it.mesh); if (it.type === 'carrion') it.mesh.material.dispose(); }

/* ===================== ✨ little emoji pops ===================== */
const emojiTex = new Map();
function etex(e){ if (!emojiTex.has(e)){ const c = makeCanvas(64, 64), x = c.getContext('2d'); x.font = '48px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(e, 32, 36); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; emojiTex.set(e, t); } return emojiTex.get(e); }
const pops = [];
function pop(e, pos, size = 1){ if (pops.length > 40 || cam.position.distanceTo(pos) > 70) return; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: etex(e), transparent: true, depthTest: false })); s.position.copy(pos); s.renderOrder = 8; scene.add(s); pops.push({ s, t: 0, size: Math.max(.8, size) }); }
function updatePops(dt){ for (let i = pops.length - 1; i >= 0; i--){ const p = pops[i]; p.t += dt; p.s.position.y += dt*.8; const k = clamp(cam.position.distanceTo(p.s.position)*.04, .6, 4)*p.size; p.s.scale.setScalar(k); p.s.material.opacity = 1 - p.t/1.8; if (p.t > 1.8){ scene.remove(p.s); p.s.material.dispose(); pops.splice(i, 1); } } }
// role badges above every fish
const badgeTex = {};
for (const [k, r] of Object.entries(ROLES)){ const c = makeCanvas(64, 64), x = c.getContext('2d'); x.fillStyle = r.col; x.globalAlpha = .9; x.beginPath(); x.arc(32, 32, 28, 0, 7); x.fill(); x.globalAlpha = 1; x.font = '34px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(r.ico, 32, 35); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; badgeTex[k] = t; }
// all badges of one role are drawn together as one point cloud (one draw instead of one per fish)
const badgePts = {};
for (const k of Object.keys(ROLES)){ const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX*3), 3)); g.setDrawRange(0, 0);
  const m = new THREE.Points(g, new THREE.PointsMaterial({ map: badgeTex[k], size: 24, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true, opacity: .85 }));
  m.frustumCulled = false; m.renderOrder = 7; scene.add(m); badgePts[k] = m; }
function drawBadges(){ const n = {}; for (const k in badgePts) n[k] = 0;
  if (S.labels && !aq.active) for (const f of fishes){ const m = badgePts[f.role]; if (!m) continue; const a = m.geometry.attributes.position.array, i = n[f.role]++*3, k = clamp(cam.position.distanceTo(f.pos)*.028, .25, 3);
    a[i] = f.pos.x; a[i+1] = f.pos.y + f.cur*.28 + k*.6; a[i+2] = f.pos.z; }
  for (const k in badgePts){ const g = badgePts[k].geometry; g.setDrawRange(0, n[k]); g.attributes.position.needsUpdate = true; badgePts[k].material.size = Math.max(14, innerHeight*.027); } }
const markerTex = (() => { const c = makeCanvas(64, 64), x = c.getContext('2d'); x.fillStyle = '#4fd1ff'; x.strokeStyle = '#03202e'; x.lineWidth = 4; x.beginPath(); x.moveTo(10, 14); x.lineTo(54, 14); x.lineTo(32, 50); x.closePath(); x.fill(); x.stroke(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTex, depthTest: false })); marker.renderOrder = 10; marker.visible = false; scene.add(marker);

/* ===================== 🐟 fish ===================== */
// fish that share a look (same fd and shape) copy one built rig instead of rebuilding it
const rigCache = new WeakMap();
function rigFor(fd){ const k = shapeStr(fd); let e = rigCache.get(fd); if (!e || e.k !== k){ e = { k, t: buildRig(fd) }; rigCache.set(fd, e); } return cloneRig(e.t); }
function fishMeshes(fd, hue){
  const rig = rigFor(fd);
  const mk = c => { const tex = new THREE.CanvasTexture(hueShift(c, hue)); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ map: tex, alphaTest: .5, roughness: .55, metalness: .05, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: .12 }); };
  const mat = mk(rig.bodyCanvas), finMat = mk(rig.finCanvas); finMat.side = THREE.DoubleSide;
  const g = new THREE.Group(), ms = [new THREE.Mesh(rig.geom, mat), new THREE.Mesh(rig.finGeom, finMat)];
  ms[1].visible = rig.hasFins;
  let pfMat = null; if (rig.pf){ pfMat = mk(rig.pf.canvas); pfMat.side = rig.pf.closed ? THREE.FrontSide : THREE.DoubleSide; ms.push(new THREE.Mesh(rig.pf.geom, pfMat)); }
  g.add(...ms); return { rig, g, ms, mats: [mat, finMat, pfMat].filter(Boolean) };
}
const profStr = p => p ? 'P' + p.map(v => (+v).toFixed(2)).join(',') : null;
const profParse = s => { if (typeof s !== 'string' || s[0] !== 'P') return null; const a = s.slice(1).split('|')[0].split(',').map(Number); return a.length === 7 && a.every(v => v > 0 && v < 5) ? a : null; };
// 🏊 the shape string also carries the swim style: 'P…|St0.50' (f = fish, d = dolphin, t = turtle + flipper thickness)
const SW = { f: 'fish', d: 'dolphin', t: 'turtle' };
const swimParse = s => { if (typeof s !== 'string') return null; const m = s.match(/\|S([fdt])([\d.]+)?/); return m ? { s: SW[m[1]], t: clamp(+(m[2] || 0), 0, 1) } : null; };
// ↔ …and the horizontal (back → belly) lines: '|H1.00,1.20,…' (5 values)
const hprofParse = s => { if (typeof s !== 'string') return null; const m = s.match(/\|H([\d.,]+)/); if (!m) return null; const a = m[1].split(',').map(Number); return a.length === 5 && a.every(v => v > 0 && v < 5) ? a : null; };
const shapeStr = fd => { const sw = fd.swim && fd.swim.s && fd.swim.s !== 'fish' ? '|S' + fd.swim.s[0] + (+fd.swim.t || 0).toFixed(2) : '', hp = fd.hprof ? '|H' + fd.hprof.map(v => (+v).toFixed(2)).join(',') : ''; return ((profStr(fd.prof) || '') + sw + hp) || null; };
const fdURLs = fd => [fd.img.toDataURL(), labelsToCanvas(fd.labels).toDataURL(), fd.fin ? fd.fin.toDataURL() : null, fd.root ? fd.root.toDataURL() : null, shapeStr(fd)];
async function fdFromURLs(imgURL, lblURL, finURL, rootURL, prof){
  const [a, b, c, d] = await Promise.all([loadImg(imgURL), loadImg(lblURL), finURL ? loadImg(finURL) : null, rootURL ? loadImg(rootURL) : null]);
  const fc = c ? makeCanvas() : null; if (c) ctx2(fc).drawImage(c, 0, 0);
  const rc = d ? makeCanvas() : null; if (d){ const x = ctx2(rc); x.imageSmoothingEnabled = false; x.drawImage(d, 0, 0); }
  const ic = makeCanvas(); ctx2(ic).drawImage(a, 0, 0);
  const lc = makeCanvas(); const lx = ctx2(lc); lx.imageSmoothingEnabled = false; lx.drawImage(b, 0, 0);
  const fd = makeFD(ic, readLabels(lc, ic), fc, rc); fd.prof = profParse(prof); fd.swim = swimParse(prof); return fd;
}
function fishThumb(fd, hue){ const c = makeCanvas(128, 64); c.getContext('2d').drawImage(hueShift(fdComposite(fd), hue), 0, 0, 128, 64); return c.toDataURL(); }
function spawnPos(len){ const x = rand(-40, 40), z = rand(-40, 40), lo = seabed(x, z) + len*.4 + 1; return new THREE.Vector3(x, rand(lo, Math.max(lo + 1, -3 - len*.1)), z); }

class Fish {
  constructor(r, fd){
    const R0 = ROLES[r.role] ? r.role : 'herb';
    Object.assign(this, { id: r.id ?? S.nextId++, name: r.name || pickName(), gender: r.gender || (Math.random() < .5 ? 'm' : 'f'), species: r.species || [], role: R0,
      genes: r.genes || { hue: 0, size: 1, speed: 1 }, len: clamp(r.len || ROLES[R0].def, ROLES[R0].len[0], ROLES[R0].len[1]), age: r.age ?? ROLES[R0].adult, energy: r.energy ?? 80,
      gen: r.gen || 1, motherId: r.motherId ?? null, fatherId: r.fatherId ?? null, partnerId: r.partnerId ?? null, breedPlan: r.breedPlan || null, inherit: r.inherit || null, lastBred: r.lastBred ?? -9, broods: r.broods || 0, eggSp: r.eggSp ?? null, diet: Array.isArray(r.diet) && r.diet.filter(k => ROLES[k]).length ? r.diet.filter(k => ROLES[k]) : null, kills: r.kills || 0, mutated: !!r.mutated, sterile: !!r.sterile,
      // saved lifespans follow later balance changes (never longer than the role allows; a fish already past it gets a short grace)
      life: r.life ? Math.min(r.life, Math.max(ROLES[R0].life*1.15, (r.age ?? 0) + rand(.5, 1.5))) : ROLES[R0].life*rand(.85, 1.15), starve: 0, fd });
    S.nextId = Math.max(S.nextId, this.id + 1);
    if (r.imgURL) this._urls = [r.imgURL, r.lblURL, r.finURL || null, r.rootURL || null, r.prof || null];
    this.thumb = r.thumb || fishThumb(fd, this.genes.hue);
    this.pos = Array.isArray(r.pos) ? new THREE.Vector3(...r.pos) : r.pos instanceof THREE.Vector3 ? r.pos.clone() : spawnPos(this.len);
    this.vel = new THREE.Vector3(rand(-.5, .5), 0, rand(-.5, .5)); this.target = this.pos.clone();
    Object.assign(this, { state: 'wander', wT: 0, thinkT: rand(0, .4), ph: rand(0, 6), fph: rand(0, 6), yaw: rand(0, 6), pitch: 0, bend: 0, prey: null, food: null, chaseT: 0, cd: 0, biteT: 0, breedT: rand(0, 1) });
    this.f = fishMeshes(fd, this.genes.hue); this.group = new THREE.Group(); this.group.rotation.order = 'YZX'; this.group.add(this.f.g);
    for (const m of this.f.ms) m.userData.fish = this;

    scene.add(this.group); this.updateScale();
  }
  get R(){ return ROLES[this.role]; }
  get adult(){ return this.age >= this.R.adult; }
  get cur(){ return this.len*(.35 + .65*Math.min(1, this.age/this.R.adult)); }   // current body length (babies grow)
  updateScale(){ this.group.scale.setScalar(this.cur); }
  setRole(r){ this.role = r; this.diet = null; this.len = clamp(this.len, ROLES[r].len[0], ROLES[r].len[1]); this.prey = this.food = null; this.state = 'wander'; this.updateScale(); }
  urls(){ return this._urls || (this._urls = fdURLs(this.fd)); }
  reMesh(){ const old = this.f; this.group.remove(old.g); old.rig.geom.dispose(); old.rig.finGeom.dispose(); if (old.rig.pf) old.rig.pf.geom.dispose(); for (const m of old.mats){ m.map.dispose(); m.dispose(); }
    this.f = fishMeshes(this.fd, this.genes.hue); this.lod = -1; this.group.add(this.f.g); for (const m of this.f.ms) m.userData.fish = this; }
  toJSON(){ const [imgURL, lblURL, finURL, rootURL, prof] = this.urls(); const o = {};
    for (const k of ['id', 'name', 'gender', 'species', 'role', 'genes', 'len', 'age', 'energy', 'gen', 'motherId', 'fatherId', 'partnerId', 'breedPlan', 'inherit', 'lastBred', 'broods', 'eggSp', 'diet', 'kills', 'mutated', 'sterile', 'life', 'thumb']) o[k] = this[k];
    return { ...o, pos: this.pos.toArray().map(v => +v.toFixed(2)), imgURL, lblURL, finURL, rootURL, prof: prof || null }; }
  dispose(){ scene.remove(this.group); 
    this.f.rig.geom.dispose(); this.f.rig.finGeom.dispose(); if (this.f.rig.pf) this.f.rig.pf.geom.dispose(); for (const m of this.f.mats){ m.map.dispose(); m.dispose(); } }
}
function addFish(r, fd){
  if (fishes.length >= MAX) return null;
  const f = new Fish(r, fd); fishes.push(f);
  archive.set(f.id, { id: f.id, name: f.name, thumb: f.thumb, species: f.species, gen: f.gen, gender: f.gender, role: f.role, status: 'alive' });
  if (archive.size > 400){ for (const [k, a] of archive){ if (a.status !== 'alive'){ archive.delete(k); if (archive.size <= 350) break; } } }
  return f;
}
function removeFish(f, why){
  const i = fishes.indexOf(f); if (i < 0) return; f.gone = true;
  // the last fish of a species leaves its looks behind, so the species can be brought back (🧬 กู้คืนปลา)
  for (const id of f.species) if (!fishes.some(o => o !== f && o.species.includes(id))){ const s = spById(id); if (s && (!s.model || f.species.length === 1)) try { s.model = { fid: f.id, urls: f.urls(), hue: f.genes.hue, len: f.len, role: f.role, thumb: f.thumb }; } catch (e){ console.warn(e); } }
  fishes.splice(i, 1);
  const a = archive.get(f.id); if (a) a.status = why;
  for (const o of fishes) if (o.prey === f){ o.prey = null; o.state = 'wander'; }
  if (sel === f) select(null);
  if (f.partnerId != null){ const p = fishes.find(o => o.id === f.partnerId); if (p){ p.partnerId = null; if (why !== 'caught') log(`💔 ${p.name} สูญเสียคู่ (${f.name})`); } }
  if (f === P.f) playDied(f, why);
  if (multi.delete(f)){ if (multi.size === 1){ const o = [...multi][0]; multi.clear(); select(o); } else if (!multi.size) select(null); else { renderInfo(); renderList(); } }
  f.dispose();
}
function die(f, why){
  if (why === 'starve' || why === 'old'){
    addItem('carrion', f.pos.clone(), 20 + 25*Math.min(1, f.cur), clamp(f.cur*.6, .4, 4));
    pop(why === 'starve' ? '💀' : '🕊️', f.pos.clone().add(new THREE.Vector3(0, f.cur*.3, 0)), f.cur*.5);
    log(why === 'starve' ? `💀 ${f.R.ico} ${f.name} อดอาหารตาย` : `🕊️ ${f.R.ico} ${f.name} ตายเพราะแก่ (อายุ ${Math.round(f.age)} วัน)`);
  }
  removeFish(f, why === 'eaten' ? 'eaten' : 'dead');
}

/* ===================== 🧠 behaviour ===================== */
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
function hideSpot(f, th){
  let best = null, bd = 32;
  const spots = REEFS.map(([x, z]) => ({ x, z, r: 9 }));
  for (const c of corals) spots.push({ x: c.x, z: c.z, r: 6 });
  if (f.role === 'herb') for (const p of patches) if (p.b > .3) spots.push({ x: p.x, z: p.z, r: 5, p });
  for (const sp of spots){ const d = Math.hypot(sp.x - f.pos.x, sp.z - f.pos.z), dh = Math.hypot(sp.x - th.pos.x, sp.z - th.pos.z);
    if (d < bd && dh > d*.6){ bd = d; best = sp; } }   // don't swim past the hunter to get there
  return best;
}
function goSleep(f){
  const spots = REEFS.map(([x, z]) => ({ x, z, r: 9 })); for (const c of corals) spots.push({ x: c.x, z: c.z, r: 6 }); for (const p of patches) if (p.b > .3) spots.push({ x: p.x, z: p.z, r: 5 });
  let best = null, bd = 45; for (const sp of spots){ const d = Math.hypot(sp.x - f.pos.x, sp.z - f.pos.z); if (d < bd){ bd = d; best = sp; } }
  f.state = 'sleep'; f.sleepIn = best; f.prey = f.food = null;
  const a = rand(0, 6.3), r = best ? rand(0, best.r*.55) : 0, x = best ? best.x + Math.cos(a)*r : f.pos.x, z = best ? best.z + Math.sin(a)*r : f.pos.z;
  f.target.set(x, seabed(x, z) + .5 + f.cur*.3, z);
}
function think(f){
  const R = f.R, night = isNight(), hungry = !S.creative && f.energy < (f.role === 'herb' ? 68 : f.role === 'small' ? 65 : 50) + (night && f.role !== 'herb' ? 6 : 0);
  // flee from a hunter of my level that is chasing me or is close and hungry
  const hk = HUNTER[f.role];
  if (hk && !S.creative){
    let th = null, td = 18;
    for (const o of fishes){ if (o === f || o.id === f.partnerId || !dietOf(o).some(k => PREY[k] === f.role)) continue; const d = o.pos.distanceTo(f.pos); if (d < td && (o.prey === f || (o.state === 'hunt' && d < 12))){ td = d; th = o; } }
    if (f.state === 'hide'){   // stay in the hideout while a hunter is near, come out when it is gone or when too hungry
      if (th) f.hideT = 5; f.hideT -= .4;
      if (f.hideT > 0 && (f.energy > 22 || S.creative)) return;
      f.state = 'wander'; f.hide = null; f.wT = 0;
    }
    // one roll per encounter: about 70% of the time the fish makes it to a hiding place
    if (th && !(f.escUntil > S.day)){ f.escUntil = S.day + 10/DAY_S; f.canHide = Math.random() < (HIDE_CHANCE[f.role] ?? 0); }
    if (th && f.canHide){ const sp = hideSpot(f, th);
      if (sp){ f.state = 'hide'; f.hide = sp; f.hideT = 5; f.food = null; const a = rand(0, 6.3), r = rand(0, sp.r*.6); f.target.set(sp.x + Math.cos(a)*r, 0, sp.z + Math.sin(a)*r); f.target.y = seabed(f.target.x, f.target.z) + .6 + f.cur*.3; return; }
    }
    if (th){ f.state = 'flee'; f.food = null; f.egg = null; f.sleepIn = null; f.target.copy(f.pos).addScaledVector(tmp.copy(f.pos).sub(th.pos).setY(0).normalize(), 16); f.target.y = f.pos.y + rand(-2, 2); return; }
  }
  if (f.state === 'flee') f.state = 'wander';
  if (f.state === 'rest'){ if (f.cd > 0) return; f.state = 'wander'; }
  // 🛡️ a fed parent stays by its eggs and drives off egg thieves (but not ones much bigger than itself)
  f.nest = f.adult && !f.spawn && f.energy > 35 && !S.creative ? clutches.find(c => c.eggs.length && (c.momId === f.id || c.dadId === f.id)) || null : null;
  f.drive = null;
  if (f.nest){ let td2 = 10 + f.cur*2; for (const o of fishes){ if (o.egg !== f.nest || o.cur > f.cur*1.4) continue; const d = o.pos.distanceTo(f.nest.pos); if (d < td2){ td2 = d; f.drive = o; } } }
  else if (f.state === 'guard') f.state = 'wander';
  if (f.egg){ if (!hungry || !clutches.includes(f.egg) || !f.egg.eggs.length || f.eggT > 25){ f.egg = null; f.state = 'wander'; f.wT = 0; } else return; }
  // 🌙 plant-eaters sleep in the reef at night (a hungry one gets up to eat)
  if (f.role === 'herb' && night && !hungry && !f.nest && f.adult){ if (f.state !== 'sleep') goSleep(f); return; }
  if (f.state === 'sleep'){ f.state = 'wander'; f.sleepIn = null; f.wT = 0; }
  if (!hungry){ if (f.state === 'hunt' || f.state === 'graze'){ f.state = 'wander'; f.prey = f.food = null; f.wT = 0; } return; }
  const pks = dietOf(f).map(k => PREY[k]).filter(Boolean);
  // 🥚 a hungry meat-eater may raid a nest that is not its own
  if (pks.length && !f.prey && !f.food && !(f.eggBan > Tm) && Math.random() < .2){
    let bc = null, bd = 24; for (const c of clutches){ if (!c.eggs.length || c.momId === f.id || c.dadId === f.id) continue; const d = c.pos.distanceTo(f.pos); if (d < bd){ bd = d; bc = c; } }
    if (bc){ f.egg = bc; f.eggT = 0; f.state = 'eggs'; f.biteT = .4; return; } }
  if (eats(f, 'herb')){
    if (f.food && (f.food.dead || (f.food.type && !items.includes(f.food)) || (f.food.b !== undefined && f.food.b < .05))) f.food = null;
    if (!f.food && !f.prey){
      let best = null, bs = Infinity;
      for (const it of items){ const d = it.pos.distanceTo(f.pos); if (d < 35 && d < bs){ bs = d; best = it; } }
      if (!best) for (const p of patches){ if (p.b < .06) continue; const d = Math.hypot(p.x - f.pos.x, p.z - f.pos.z)/(p.b + .1); if (d < bs){ bs = d; best = p; } }
      if (best){ f.food = best; f.state = 'graze';
        if (best.blades){ const a = rand(0, 6.3), r = rand(0, 4); f.target.set(best.x + Math.cos(a)*r, 0, best.z + Math.sin(a)*r); f.target.y = seabed(f.target.x, f.target.z) + 1.2 + f.cur*.3; } }
    }
  }
  if (pks.length && !f.food){
    if (f.prey && f.prey.hidden){ pop('😤', f.pos.clone().add(tmp.set(0, f.cur*.4, 0)), f.cur*.5); f.prey = null; f.state = 'rest'; f.cd = 5; return; }
    if (f.prey && (f.prey.gone || f.chaseT > 22)){ f.prey = null; f.state = 'rest'; f.cd = 6; return; }
    if (!f.prey){
      // rare prey is hard to find (hiding in the reef), so predators cannot wipe out the last few
      let nP = 0; for (const o of fishes) if (pks.includes(o.role)) nP++;
      let best = null, bd = 8 + 37*clamp((nP - 2)/(f.role === 'big' ? 6 : 12), 0, 1);
      for (const o of fishes){ if (o === f || o.id === f.partnerId || !pks.includes(o.role) || o.hidden || o.cur > f.cur*1.3 || guarded(o)) continue; const d = o.pos.distanceTo(f.pos); if (d < bd){ bd = d; best = o; } }
      if (best){ f.prey = best; f.state = 'hunt'; f.chaseT = 0; }
    }
  }
}
// 🗺️ spatial grid so each fish only checks its neighbours for bumping (big fish go in a list everyone checks)
const GC = 4, grid = new Map(), bigList = [], nearBuf = []; let gridFrame = -1;
function buildGrid(){ gridFrame = frame; grid.clear(); bigList.length = 0;
  for (const o of fishes){ const c = o.cur; if (c > GC){ bigList.push(o); continue; }
    const key = Math.floor(o.pos.x/GC)*73856093 ^ Math.floor(o.pos.y/GC)*19349663 ^ Math.floor(o.pos.z/GC)*83492791; let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(o); } }
function nearFish(f, L){ if (gridFrame !== frame) buildGrid(); nearBuf.length = 0; for (const o of bigList) nearBuf.push(o);
  const reach = Math.ceil(((L + GC)*.55 + .25)/GC), cx = Math.floor(f.pos.x/GC), cy = Math.floor(f.pos.y/GC), cz = Math.floor(f.pos.z/GC);
  for (let x = cx - reach; x <= cx + reach; x++) for (let y = cy - reach; y <= cy + reach; y++) for (let z = cz - reach; z <= cz + reach; z++){
    const a = grid.get(x*73856093 ^ y*19349663 ^ z*83492791); if (a) for (const o of a) nearBuf.push(o); }
  return nearBuf; }
function updateFish(f, dt, dd){
  const R = f.R, L = f.cur;
  // ----- energy, age, death -----
  if (!S.creative){
    f.energy -= R.burn*dd*(f === P.f ? (P.sleep ? .35 : P.sprint ? 1.6 : 1) : f.state === 'hunt' || f.state === 'flee' ? 1.5 : f.state === 'sleep' ? .5 : 1);
    if (f.energy <= 0){ f.energy = 0; f.starve += dd; if (f.starve > .35) return die(f, 'starve'); } else f.starve = 0;
    f.age += dd*(P.f && !f.adult && myKid(f) && f.pos.distanceTo(P.f.pos) < 10 + P.f.cur*2 ? 1.5 : 1); if (f.age > f.life) return die(f, 'old');
  } else { f.energy = Math.max(f.energy, 80); f.age = Math.min(f.age + dd, Math.max(f.age, f.life*.9)); }
  if (f.age < R.adult + .05) f.updateScale();
  f.cd -= dt; f.thinkT -= dt; f.chaseT += f.state === 'hunt' ? dt : 0;
  if (f.thinkT <= 0){ f.thinkT = .35 + Math.random()*.15; if (f !== P.f && !f.spawn) think(f); }
  // ----- where to go -----
  const cruise = (.5 + .55*Math.sqrt(L))*(f.genes.speed || 1);
  let spd = cruise;
  if (f.spawn) spd = spawnSteer(f, dt, cruise, L);
  else if (f === P.f) spd = playSteer(f, dt, cruise, L);
  else if (f.state === 'hunt' && f.prey){ f.target.copy(f.prey.pos); spd = cruise*1.75; }
  else if (f.state === 'flee') spd = cruise*1.8;
  else if (f.state === 'hide') spd = f.hidden ? cruise*.25 : cruise*1.8;
  else if (f.state === 'graze' && f.food){ if (f.food.type) f.target.copy(f.food.pos); spd = cruise*1.15; }
  else if (f.state === 'eggs' && f.egg){ f.target.copy(f.egg.pos); f.target.y += .3 + L*.3; spd = cruise*1.25; f.eggT += dt; }
  else if (f.state === 'sleep'){ spd = f.pos.distanceTo(f.target) > 1.2 ? cruise*.8 : cruise*.08; }
  else if (f.nest && clutches.includes(f.nest)){ const n = f.nest, o = f.drive; f.state = 'guard';
    if (o && !o.gone && o.egg === n){ f.target.copy(o.pos); spd = cruise*1.9; if (f.pos.distanceTo(o.pos) < (L + o.cur)*.5 + .6) scareThief(o, f); }
    else { f.wT -= dt; if (f.wT <= 0 || f.pos.distanceTo(n.pos) > 5 + L*2){ const a = rand(0, 6.3), r = rand(1, 2.5 + L); f.target.set(n.pos.x + Math.cos(a)*r, n.pos.y + .8 + L*.4 + rand(0, 1.2), n.pos.z + Math.sin(a)*r); f.wT = rand(1.5, 3); } spd = cruise*.8; } }
  else { f.wT -= dt;
    if (P.f && !f.adult && myKid(f)){ const d = f.pos.distanceTo(P.f.pos);   // 👶 young follow the parent the player plays
      if (d > 3 + P.f.cur*1.5 && (d < 40 || P.callT > Tm) && (f.wT <= 0 || d > 6 + P.f.cur*2)){ f.target.copy(P.f.pos).add(tmp2.set(rand(-2, 2), rand(-.5, 1), rand(-2, 2))); f.wT = rand(.8, 1.6); } }
    const pt = f.partnerId != null && f.gender === 'm' ? fishes.find(o => o.id === f.partnerId) : null;
    if (f.partnerId != null && f.gender === 'm' && !pt) f.partnerId = null;
    if (pt && (f.wT <= 0 || f.pos.distanceTo(pt.pos) > 4 + L*2)){ f.target.copy(pt.pos).add(tmp2.set(rand(-1.5, 1.5) - L, rand(-.5, .5), rand(-1.5, 1.5))); f.wT = rand(1, 2); }
    if (f.wT <= 0 || f.pos.distanceTo(f.target) < Math.max(1, L)){
      const r = 14 + L*4;
      if (Math.random() < .35){ const a = rand(0, 6.3), q = Math.sqrt(Math.random())*WATCH.r; f.target.set(WATCH.x + Math.cos(a)*q, 0, WATCH.z + Math.sin(a)*q);   // 🎬 swim past the viewing spot now and then, low over the reef
        const tlo = seabed(f.target.x, f.target.z) + L*.4 + 1; f.target.y = tlo + rand(0, 4 + L); f.wT = rand(15, 25); }   /* long enough to get there from across the sea */
      else { f.target.set(clamp(f.pos.x + rand(-r, r), -BOUND, BOUND), 0, clamp(f.pos.z + rand(-r, r), -BOUND, BOUND));
        const tlo = seabed(f.target.x, f.target.z) + L*.4 + 1; f.target.y = rand(tlo, Math.max(tlo + .5, -2 - L*.12)); f.wT = rand(5, 12); }
    } }
  // hidden = tucked into the reef / algae, close to the bottom
  const wasHidden = f.hidden; f.hidden = f.state === 'hide' && f.hide && Math.hypot(f.pos.x - f.hide.x, f.pos.z - f.hide.z) < f.hide.r && f.pos.y < seabed(f.pos.x, f.pos.z) + 2.5 + L*.4
    || (f.state === 'sleep' && !!f.sleepIn && Math.hypot(f.pos.x - f.sleepIn.x, f.pos.z - f.sleepIn.z) < f.sleepIn.r && f.pos.y < seabed(f.pos.x, f.pos.z) + 2.5 + L*.4);   // asleep in the reef = out of sight too
  if (f.hidden && f.hide?.p){ f.biteT -= dt; if (f.biteT <= 0){ f.biteT = 1.6; if (f.hide.p.b > .05 && f.energy < 95){ f.hide.p.b = Math.max(0, f.hide.p.b - (.015 + .03*L)); f.energy = Math.min(100, f.energy + 12 + 14*Math.min(1, L)); } } }
  if (f.hidden && !wasHidden && f.state === 'hide') pop('🫣', f.pos.clone().add(tmp.set(0, L*.4, 0)), L*.5);
  if (f.hidden && f.state === 'hide' && f.pos.distanceTo(f.target) < .6){ const a = rand(0, 6.3), r = rand(0, f.hide.r*.6); f.target.set(f.hide.x + Math.cos(a)*r, 0, f.hide.z + Math.sin(a)*r); f.target.y = seabed(f.target.x, f.target.z) + .6 + L*.3; }
  const des = tmp.copy(f.target).sub(f.pos); const dist = des.length(); des.normalize().multiplyScalar(spd);
  if ((frame + f.id) % 2 === 0){
    const sep = tmp2.set(0, 0, 0);
    const near = nearFish(f, L);
    for (let ni = 0; ni < near.length; ni++){ const o = near[ni]; if (o === f || o === f.prey || (f.spawn && (o === f.spawn.mom || o === f.spawn.dad))) continue; const dx = f.pos.x - o.pos.x, dy = f.pos.y - o.pos.y, dz = f.pos.z - o.pos.z, d2 = dx*dx + dy*dy + dz*dz, rr = (L + o.cur)*.55 + .25;
      if (d2 < rr*rr && d2 > 1e-6){ const d = Math.sqrt(d2); sep.x += dx/d*(rr - d); sep.y += dy/d*(rr - d); sep.z += dz/d*(rr - d); } }
    f.sep = sep.clone().multiplyScalar(1.5);
  }
  if (f.sep) des.add(f.sep);
  const lo = seabed(f.pos.x, f.pos.z) + L*.3 + .5, hi = -1.2 - L*.1;
  if (f.pos.y < lo + .8) des.y += 1; if (f.pos.y > hi - .5) des.y -= 1;
  const turn = (f.spawn ? 5 : f === P.f ? 4 : f.state === 'hunt' || f.state === 'flee' ? 2.6 : 1.5)/Math.sqrt(Math.max(.3, L));
  f.vel.lerp(des, Math.min(1, dt*turn));
  const vl = f.vel.length(); if (vl > spd*1.4) f.vel.multiplyScalar(spd*1.4/vl);
  f.pos.addScaledVector(f.vel, dt);
  f.pos.x = clamp(f.pos.x, -BOUND, BOUND); f.pos.z = clamp(f.pos.z, -BOUND, BOUND); f.pos.y = clamp(f.pos.y, lo, Math.max(lo, hi));
  // ----- eating -----
  if (f.state === 'hunt' && f.prey){
    const p = f.prey, reach = L*.45 + p.cur*.35 + .3;
    if (!p.hidden && p.pos.distanceTo(f.pos) < reach && f.cd <= 0){
      if (Math.random() < (f.role === 'big' ? .45 : .5)){
        const gain = 35 + 45*Math.min(1, p.cur/L*1.5);
        f.energy = Math.min(100, f.energy + gain); f.kills++; D.stat('hunts');
        addItem('carrion', p.pos.clone(), 12, clamp(p.cur*.35, .25, 2));
        pop('😋', p.pos.clone().add(tmp.set(0, L*.3, 0)), L*.5);
        if (sel === p) toast(`😱 <b>${p.name}</b> ถูก ${f.R.ico} <b>${f.name}</b> กินแล้ว`);
        die(p, 'eaten'); f.prey = null; f.state = 'rest'; f.cd = 4;
      } else { f.cd = 2.5; p.vel.addScaledVector(tmp.copy(p.pos).sub(f.pos).normalize(), p.cur*2 + 2); pop('💨', p.pos.clone(), p.cur*.4); }
    }
  } else if (f.state === 'graze' && f.food){
    const fo = f.food;
    if (fo.type){ if (fo.pos.distanceTo(f.pos) < L*.6 + .7){ f.energy = Math.min(100, f.energy + fo.v); removeItem(fo); f.food = null; f.thinkT = 0; } }
    else if (dist < 2 + L){
      f.biteT -= dt;
      if (f.biteT <= 0){ f.biteT = 1.4; const bite = .015 + .03*L; if (fo.b > .05){ fo.b = Math.max(0, fo.b - bite); f.energy = Math.min(100, f.energy + 14 + 16*Math.min(1, L)); } else f.food = null;
        const a = rand(0, 6.3), r = rand(0, 4); f.target.set(fo.x + Math.cos(a)*r, 0, fo.z + Math.sin(a)*r); f.target.y = seabed(f.target.x, f.target.z) + 1.2 + L*.3; }
    }
  }
  if (f.state === 'eggs' && f.egg && f.pos.distanceTo(f.egg.pos) < L*.5 + 1.3){ f.biteT -= dt; if (f.biteT <= 0){ f.biteT = 1.3; eatEgg(f, f.egg); } }
  if (f === P.f && frame % 6 === 0) playGuard(f);
  if (f.state === 'sleep' && f.hidden && Math.random() < dt*.08 && L > .3) pop('💤', f.pos.clone().add(tmp.set(0, L*.4 + .2, 0)), L*.4 + .2);
  // ----- breeding: a well-fed adult female near a well-fed adult male of the same species -----
  f.breedT -= dt;
  if (f.breedT <= 0){ f.breedT = 1 + Math.random();
    if (f !== P.f && !f.spawn && f.gender === 'f' && f.adult && f.energy > (f.partnerId != null ? 50 : 65) && S.day - f.lastBred >= breedCool(f) && canBreedMore(f) && fishes.length + eggCount() < MAX - 1){
      const key = f.species.join(), partner = f.partnerId != null ? fishes.find(o => o.id === f.partnerId) : null;
      let mate = null;
      if (partner){ if (!partner.spawn && partner.adult && partner.energy > 40 && S.day - partner.lastBred >= breedCool(partner)*.5 && canBreedMore(partner) && partner.pos.distanceTo(f.pos) < 45) mate = partner; }   // 💕 a pair set by the player always gets its chance
      else mate = (f.role === 'herb' ? herbRoom() : predRoom(f.role)) && fishes.find(o => o !== f && !o.spawn && o.gender === 'm' && o.partnerId == null && o.role === f.role && o.adult && o.energy > 40 && (o.species.join() === key || (f.species.length > 1 && o.species.some(id => f.species.includes(id)))) && S.day - o.lastBred >= breedCool(o)*.5 && canBreedMore(o) && o.pos.distanceTo(f.pos) < 45);
      if (mate){ f.lastBred = mate.lastBred = S.day; f.broods = (f.broods || 0) + 1; mate.broods = (mate.broods || 0) + 1; f.energy -= 22; mate.energy -= 8;
        const [b0, b1] = broodRange(f, mate), n = b0 + Math.floor(Math.random()*(b1 - b0 + 1));
        startSpawn(f, mate, n); }
    }
  }
  // ----- pose -----
  const hs = Math.hypot(f.vel.x, f.vel.z), sp = f.vel.length(); let yr = 0;
  if (hs > .03){ let dd2 = Math.atan2(-f.vel.z, f.vel.x) - f.yaw; dd2 = Math.atan2(Math.sin(dd2), Math.cos(dd2)); const st = dd2*Math.min(1, dt*turn*1.6); f.yaw += st; yr = st/Math.max(dt, 1e-3); }
  f.pitch = lerp(f.pitch, clamp(Math.atan2(f.vel.y, hs + .2), -.6, .6), Math.min(1, dt*2));
  f.bend = lerp(f.bend, clamp(-yr*.15, -.35, .35), Math.min(1, dt*4));
  f.ph += dt*(2.2 + sp/Math.max(.25, L)*2.5)/Math.max(.5, Math.sqrt(L))*2.4; f.fph += dt*(3 + sp);
  f.group.position.copy(f.pos); f.group.rotation.set(0, f.yaw, f.pitch);
  if (aq.active) return;   // hidden behind the aquarium: no need to animate
  const dc = Math.max(.1, cam.position.distanceTo(f.pos)), q = L/dc;
  const vis = dc < Q.dist + L*2; if (f.group.visible !== vis) f.group.visible = vis; f.far = !vis; if (!vis) return;   // past the draw distance (lost in the fog)
  { // 🔭 level of detail: the smaller the fish looks on screen, the bigger its mesh cells
    const px = q*innerHeight*.96/Q.lod, lv = px > 380 ? 0 : px > 190 ? 1 : px > 95 ? 2 : 3;
    if (f.lod !== lv){ f.lod = lv; const rg = f.f.rig; rg.lv = lv; rg.geom.setIndex(rg.geom.userData.lod[lv]); rg.finGeom.setIndex(rg.finGeom.userData.lod[lv]); } f.far = lv === 3; }
  if (q < .012) return; if ((frame + f.id) % [1, 1, 2, 4][f.lod]) return;   // small on screen: bend less often
  if (frFrame !== frame){ frFrame = frame; PM4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); FRU.setFromProjectionMatrix(PM4); }
  SPH.center.copy(f.pos); SPH.radius = L*.8 + .5; if (!FRU.intersectsSphere(SPH)) return;   // off-screen: skip the costly bend
  deformRig(f.f.rig, f.ph, f.fph, .05 + Math.min(.08, sp/Math.max(.3, L)*.06), f.bend);
}
// herbivores need algae: each algae bed feeds about 6 of them, and they stop breeding when the algae runs low
const herbCap = () => Math.round(patches.reduce((a, p) => a + 2 + 5*p.b, 0));
function herbRoom(){ let h = 0; for (const o of fishes) if (o.role === 'herb') h++; h += eggCount('herb');
  const al = patches.length ? patches.reduce((a, p) => a + p.b, 0)/patches.length : 0; return al > .2 && h < herbCap() && fishes.length + eggCount() < MAX - 12; }
// predators only raise young when there is enough prey for one more mouth
function predRoom(role){ const pk = PREY[role]; let p = 0, me = 0; for (const o of fishes){ if (o.role === pk) p++; else if (o.role === role) me++; } me += eggCount(role);
  return p > me*(role === 'small' ? 2 : 1.6); }
/* ===================== 🥚 eggs: the mother lays a clutch in coral or algae, the babies hatch later ===================== */
const HATCH = { herb: .35, small: .55, big: .8 };   // days until hatching
const eggCount = role => clutches.reduce((a, c) => a + (!role || c.role === role ? c.eggs.length : 0), 0);
const eggGeo = new THREE.SphereGeometry(1, 10, 8);
let nextClutch = 1;
const eggSz = c => clamp(.09 + .03*c.momLen, .1, .35);
function eggBalls(c, k, at){ const sz = eggSz(c), g = c.mesh;
  for (let i = 0; i < k*8 && g.children.length < 60; i++){ const m = new THREE.Mesh(eggGeo, g.userData.mat), a = rand(0, 6.3), r = Math.sqrt(Math.random())*sz*(i ? 2.5 : 1);
    if (at) m.position.copy(at).add(tmp2.set(Math.cos(a)*r, rand(0, sz*1.5), Math.sin(a)*r)); else { const q = Math.sqrt(Math.random())*sz*6; m.position.set(Math.cos(a)*q, rand(0, sz*2), Math.sin(a)*q); }
    m.scale.setScalar(sz*rand(.8, 1.15)); m.userData.clutch = c; g.add(m); } }
function clutchMesh(c){
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(((((c.hue || 0) + 25)/360) % 1 + 1) % 1, .9, .62), emissive: new THREE.Color().setHSL(((((c.hue || 0) + 25)/360) % 1 + 1) % 1, .9, .35), emissiveIntensity: .8, transparent: true, opacity: .9, roughness: .3 });
  g.userData.mat = mat; g.position.copy(c.pos); scene.add(g); c.mesh = g; eggBalls(c, c.eggs.length);
}
function nestSpot(mom){
  const spots = REEFS.map(([x, z]) => ({ x, z, r: 7, n: 'แนวปะการัง' }));
  for (const c of corals) spots.push({ x: c.x, z: c.z, r: 4, n: 'ปะการังที่คุณวาง' });
  for (const p of patches) if (p.b > .3) spots.push({ x: p.x, z: p.z, r: 4, n: 'ดงสาหร่าย' });
  if (Math.random() < .6){ const a = rand(0, 6.3), r = Math.sqrt(Math.random())*WATCH.r*.7, x = WATCH.x + Math.cos(a)*r, z = WATCH.z + Math.sin(a)*r;   // 🎬 most nests go to the viewing spot
    return { pos: new THREE.Vector3(x, seabed(x, z) + .05, z), where: 'มุมชมปลา 🎬' }; }
  let best = null, bd = 40; for (const sp of spots){ const d = Math.hypot(sp.x - mom.pos.x, sp.z - mom.pos.z); if (d < bd){ bd = d; best = sp; } }
  const a = rand(0, 6.3), r = best ? rand(0, best.r) : 0, x = best ? best.x + Math.cos(a)*r : mom.pos.x, z = best ? best.z + Math.sin(a)*r : mom.pos.z;
  return { pos: new THREE.Vector3(x, seabed(x, z) + .05, z), where: best ? best.n : 'พื้นทราย' };
}
function makeEggs(mom, dad, n){
  const R = mom.R, eggs = [];
  for (let i = 0; i < n; i++){
    const gender = Math.random() < .5 ? 'm' : 'f';
    let res = null; try { res = breedData(mom, dad, { gender, pick: partPlan(mom, dad, gender) }); } catch (e){ console.warn(e); }
    eggs.push({ gender, inherit: res?.inherit || null, fd: res?.fd || (gender === 'm' ? dad : mom).fd, genes: res?.genes || { ...(gender === 'm' ? dad : mom).genes }, mutated: !!res?.mutated,
      len: +clamp((mom.role === dad.role ? (mom.len + dad.len)/2 : mom.len)*rand(.9, 1.1), R.len[0], R.len[1]).toFixed(2) });   // a cross between diets has the mother's size
  }
  return eggs;
}
function newClutch(mom, dad, eggs, nest){
  const hybrid = mom.species.join() !== dad.species.join(), sp = [...new Set([...mom.species, ...dad.species])].sort((a, b) => a - b);
  const c = { id: nextClutch++, momId: mom.id, dadId: dad.id, momName: mom.name, dadName: dad.name, momThumb: mom.thumb, dadThumb: dad.thumb, momLen: mom.len, hue: mom.genes.hue,
    role: mom.role, eggSp: momLine(mom), diet: childDiet(mom, dad), species: hybrid ? sp : mom.species.slice(), hybrid, paired: mom.partnerId === dad.id, gen: Math.max(mom.gen, dad.gen) + 1, eggs, pos: nest.pos, where: nest.where, t: 0, hatchAt: HATCH[mom.role] };
  clutchMesh(c); clutches.push(c); return c;
}
function announceEggs(c, n){ const R = ROLES[c.role], mom = { name: c.momName }, dad = { name: c.dadName }, hybrid = c.hybrid;
  pop('🥚', c.pos.clone().add(tmp.set(0, 1, 0)), 1); D.stat('eggs');
  log(`🥚 ${R.ico} ${mom.name} × ${dad.name} วางไข่ ${n} ฟองใน${c.where}${hybrid ? ' 🧪 ลูกผสม' : ''}`);
  if ((sel && (sel.id === c.momId || sel.id === c.dadId)) || c.paired) toast(`🥚 <b>${esc(mom.name)}</b> × <b>${esc(dad.name)}</b> วางไข่ ${n} ฟองใน${c.where} · ฟักใน ~${Math.round(c.hatchAt*24)} ชม.ในเกม`, { label: '🥚 ดูไข่', fn: () => openEggs(c) });
  if ($('eggModal').style.display === 'flex') renderEggs();
}
function layEggs(mom, dad, n, here){   // instant clutch (no courtship)
  const nest = here ? { pos: new THREE.Vector3(mom.pos.x, seabed(mom.pos.x, mom.pos.z) + .05, mom.pos.z), where: 'ตรงที่คุณอยู่' } : nestSpot(mom);
  announceEggs(newClutch(mom, dad, makeEggs(mom, dad, n), nest), n);
}
/* ----- 💞 spawning: the pair swims to the nest, circles each other up and down, comes together side by side, and the eggs sink one by one ----- */
const spawns = [], drops = [], COURT = 8;
function startSpawn(mom, dad, n, here){
  const eggs = makeEggs(mom, dad, n), L = Math.max(mom.cur, dad.cur);
  const mid = mom.pos.clone().lerp(dad.pos, .5);
  const nest = here ? { pos: new THREE.Vector3(mid.x, seabed(mid.x, mid.z) + .05, mid.z), where: 'ตรงที่คุณอยู่' } : nestSpot(mom);
  const sp = { mom, dad, eggs, n, nest, L, here, t: 0, ph: here ? 'court' : 'go', a: Math.atan2(mom.pos.z - nest.pos.z, mom.pos.x - nest.pos.x), yph: 0, dir: Math.random() < .5 ? 1 : -1, i: 0, dropT: 0, c: null, heartT: 0,
    gap: (mom.cur + dad.cur)*.16 + .06, cr: .5 + .55*Math.sqrt(L), ctr: new THREE.Vector3(nest.pos.x, 0, nest.pos.z),
    undo: [mom.lastBred, dad.lastBred, mom.broods, dad.broods] };
  spawnBase(sp); sp.y0 = Math.max(sp.base, mid.y);
  for (const f of [mom, dad]){ f.spawn = sp; f.prey = f.food = null; f.hide = null; f.hidden = false; f.state = 'mate'; }
  mom.lastBred = dad.lastBred = S.day; mom.broods = (mom.broods || 0) + 1; dad.broods = (dad.broods || 0) + 1; mom.energy -= 22; dad.energy -= 8;
  spawns.push(sp); pop('💗', mid.add(tmp.set(0, L*.5 + .4, 0)), L*.6 + .4);
  return sp;
}
function spawnBase(sp){ const L = sp.L, g = seabed(sp.ctr.x, sp.ctr.z);
  sp.base = Math.min(g + 2.2 + L*1.2, -2.5 - L*.6); sp.low = Math.min(g + .9 + L*.45, sp.base); }
// where each of the pair should be right now: opposite sides of a shrinking circle, weaving up and down, then side by side
function spawnSteer(f, dt, cruise, L){
  const sp = f.spawn; f.state = 'mate';
  if (f === P.f) P.stam = clamp(P.stam + 9*dt, 0, 100);
  if (sp.ph === 'go'){ f.target.set(sp.ctr.x, sp.base, sp.ctr.z); return cruise*1.3; }
  const dad = f === sp.dad, m = sp.ph === 'court' ? clamp((sp.t/COURT - .4)/.35, 0, 1) : 1, mm = m*m*(3 - 2*m);
  const r0 = lerp(2.4*sp.L + 1.6, 1.1*sp.L + .6, sp.ph === 'court' ? clamp(sp.t/(COURT*.7), 0, 1) : 1);
  const ang = sp.a + (dad ? Math.PI*(1 - mm) : 0), r = r0 + (dad ? sp.gap*mm : 0);
  const k = clamp(sp.t/(COURT*.8), 0, 1), amp = sp.ph === 'lay' ? .2 : lerp(1 + sp.L*.8, .5, mm), yb = sp.ph === 'lay' ? lerp(sp.base, sp.low, clamp(sp.t/2.5, 0, 1)) : lerp(sp.y0, sp.base, k*k*(3 - 2*k));   // the dance spirals down to the nest
  const y = yb + Math.sin(sp.yph + (dad ? Math.PI*(1 - mm) : 0))*amp + (dad ? sp.gap*.25*mm : 0);
  const w = sp.w || 0, x = sp.ctr.x + Math.cos(ang)*r, z = sp.ctr.z + Math.sin(ang)*r;
  const tx = -Math.sin(ang)*sp.dir, tz = Math.cos(ang)*sp.dir, v = w*r;   // along the circle
  f.target.set(x + tx*v*.45, y + Math.cos(sp.yph)*amp*.35, z + tz*v*.45);
  const off = Math.hypot(f.pos.x - x, f.pos.y - y, f.pos.z - z);
  return Math.min(cruise*2.6, v + off*1.4 + .05);
}
function updateSpawns(dt){
  for (const sp of [...spawns]){
    const { mom, dad } = sp;
    if (!fishes.includes(mom) || !fishes.includes(dad)){ endSpawn(sp, true); continue; }
    sp.t += dt;
    if (sp.ph === 'go'){
      const d = Math.max(Math.hypot(mom.pos.x - sp.ctr.x, mom.pos.z - sp.ctr.z), Math.hypot(dad.pos.x - sp.ctr.x, dad.pos.z - sp.ctr.z));
      if (d < 3 + sp.L*2.5 || sp.t > 25){
        if (d >= 3 + sp.L*2.5){ const mid = mom.pos.clone().lerp(dad.pos, .5); sp.ctr.set(mid.x, 0, mid.z); sp.nest = { pos: new THREE.Vector3(mid.x, seabed(mid.x, mid.z) + .05, mid.z), where: 'พื้นทราย' }; spawnBase(sp); }
        sp.ph = 'court'; sp.t = 0; sp.y0 = Math.max(sp.base, (mom.pos.y + dad.pos.y)/2); sp.a = Math.atan2(mom.pos.z - sp.ctr.z, mom.pos.x - sp.ctr.x); }
      continue; }
    const r0 = lerp(2.4*sp.L + 1.6, 1.1*sp.L + .6, sp.ph === 'court' ? clamp(sp.t/(COURT*.7), 0, 1) : 1);
    sp.w = sp.cr*(sp.ph === 'lay' ? .55 : 1.25)/r0; sp.a += sp.dir*sp.w*dt; sp.yph += dt*(sp.ph === 'lay' ? .6 : 1.6);
    sp.heartT -= dt; if (sp.heartT <= 0){ sp.heartT = sp.ph === 'court' ? 2.2 : 3; pop('💕', mom.pos.clone().lerp(dad.pos, .5).add(tmp.set(0, sp.L*.5 + .3, 0)), sp.L*.45 + .3); }
    if (sp.ph === 'court'){ if (sp.t >= COURT){ sp.ph = 'lay'; sp.t = 0; sp.dropT = 1; sp.c = newClutch(mom, dad, [], sp.nest); } }
    else { sp.dropT -= dt;
      if (sp.i < sp.eggs.length && sp.dropT <= 0){ dropEgg(sp); sp.dropT = clamp(4.5/sp.eggs.length, .18, .7)*rand(.7, 1.3); }
      if (sp.i >= sp.eggs.length && sp.dropT < -1.2) endSpawn(sp); }
  }
  for (const d of [...drops]){ const m = d.m; d.t += dt;
    m.position.y -= d.vs*dt; m.position.x = lerp(m.position.x, d.to.x, Math.min(1, dt*.8)) + Math.sin(d.t*2.3 + d.ph)*.004; m.position.z = lerp(m.position.z, d.to.z, Math.min(1, dt*.8)) + Math.cos(d.t*1.9 + d.ph)*.004;
    m.rotation.x += dt; if (m.position.y > d.to.y) continue;
    scene.remove(m); drops.splice(drops.indexOf(d), 1);
    if (clutches.includes(d.c)){ d.c.eggs.push(d.e); eggBalls(d.c, 1, d.c.mesh.worldToLocal(d.to.clone())); if ($('eggModal').style.display === 'flex') renderEggs(); } }
}
function dropEgg(sp){
  const e = sp.eggs[sp.i++], c = sp.c, mom = sp.mom, sz = eggSz(c), m = new THREE.Mesh(eggGeo, c.mesh.userData.mat);
  m.scale.setScalar(sz*1.1); m.position.copy(mom.pos).add(tmp.set(rand(-.1, .1), -mom.cur*.12, rand(-.1, .1)));   // from her belly
  scene.add(m);
  const a = rand(0, 6.3), r = Math.sqrt(Math.random())*sz*6;
  drops.push({ m, c, e, t: 0, ph: rand(0, 6.3), vs: rand(.45, .75), to: c.pos.clone().add(tmp.set(Math.cos(a)*r, sz*.5, Math.sin(a)*r)) });
}
function endSpawn(sp, broke){
  const i = spawns.indexOf(sp); if (i < 0) return; spawns.splice(i, 1);
  for (const f of [sp.mom, sp.dad]) if (f.spawn === sp){ f.spawn = null; if (fishes.includes(f)){ f.state = f === P.f ? 'idle' : 'wander'; f.wT = 0; f.target.copy(f.pos); } }
  const n = sp.i, pf = P.f && (P.f === sp.mom || P.f === sp.dad) ? P.f : null, other = pf === sp.mom ? sp.dad : sp.mom;
  if (!n){   // broken off before any egg: they may try again
    if (sp.c) removeClutch(sp.c);
    [sp.mom.lastBred, sp.dad.lastBred, sp.mom.broods, sp.dad.broods] = sp.undo;
    if (pf && fishes.includes(pf)) playHint(`💔 ${other.name} จากไปก่อนวางไข่ · ลองหาคู่ใหม่`, 5000);
    return; }
  announceEggs(sp.c, n); if (pf) misAdd('mSpawn');
  if (pf) playHint(`💕 ผสมพันธุ์กับ ${other.name} แล้ว! วางไข่ ${n} ฟอง${sp.here ? 'ตรงนี้' : 'ใน' + sp.c.where}${broke ? ` (ถูกขัดจังหวะ ${sp.eggs.length - n} ฟองไม่ได้วาง)` : ''} · ฟักใน ~${Math.round(sp.c.hatchAt*24)} ชม.ในเกม`, 6000);
}
function removeClutch(c){ scene.remove(c.mesh); c.mesh.userData.mat.dispose(); clutches.splice(clutches.indexOf(c), 1); }
function eatEgg(f, c, me){
  if (!clutches.includes(c) || !c.eggs.length) return true;
  c.eggs.pop(); c.eaten = (c.eaten || 0) + 1;
  for (let i = 0; i < 8 && c.mesh.children.length > (c.eggs.length ? 1 : 0); i++) c.mesh.remove(c.mesh.children[c.mesh.children.length - 1]);
  const gain = 6 + 4*Math.min(1, ROLES[c.role].len[1]/3); f.energy = Math.min(100, f.energy + gain);
  pop('🥚', c.pos.clone().add(tmp.set(0, .6, 0)), .7);
  const mine = P.f && (c.momId === P.f.id || c.dadId === P.f.id);
  if (mine && !me && !(c.warnT > Tm)){ c.warnT = Tm + 6; playHint(`⚠️ ${f.R.ico} ${f.name} กำลังกินไข่ของคุณ! ว่ายไปชนไล่เลย`, 5000); }
  else if (!me && !mine && c.paired && !c.warned){ c.warned = true; toast(`⚠️ <b>${esc(f.name)}</b> กำลังขโมยกินไข่ของ ${esc(c.momName)} × ${esc(c.dadName)}`, { label: '🎥 ดู', fn: () => { select(f); frame1(f); setFollow(true); } }); }
  if (me) playHint(`😋 กินไข่ +${Math.round(gain)} (เหลือ ${c.eggs.length} ฟอง)`, 1500);
  if (!c.eggs.length){ log(`🥚 ไข่ของ ${c.momName} × ${c.dadName} ถูก ${f.R.ico} ${f.name} กินหมด`); removeClutch(c); for (const o of fishes) if (o.egg === c){ o.egg = null; o.state = 'wander'; } }
  if ($('eggModal').style.display === 'flex') renderEggs();
  return !c.eggs.length || f.energy >= 97;
}
function scareThief(o, by){
  o.egg = null; o.eggBan = Tm + 45; o.state = 'flee';
  o.target.copy(o.pos).addScaledVector(tmp.copy(o.pos).sub(by.pos).setY(0).normalize(), 18); o.target.y = o.pos.y + rand(-1, 2);
  o.vel.addScaledVector(tmp.copy(o.pos).sub(by.pos).normalize(), o.cur + 2);
  pop('💢', by.pos.clone().add(tmp.set(0, by.cur*.4 + .3, 0)), by.cur*.5 + .3); pop('💨', o.pos.clone(), o.cur*.5 + .2);
  if (by === P.f){ playHint(`💢 ไล่ ${o.name} ออกไปแล้ว! ไข่ปลอดภัย`, 3500); misAdd('mGuard'); }
  else if (!(by.lastScare > Tm - 20)){ by.lastScare = Tm; log(`🛡️ ${by.name} ไล่ ${o.R.ico} ${o.name} ออกจากรัง`); }
}
function playGuard(f){ for (const o of fishes){ if (!o.egg || !(o.egg.momId === f.id || o.egg.dadId === f.id)) continue; if (o.pos.distanceTo(f.pos) < (f.cur + o.cur)*.5 + 1) scareThief(o, f); } }
function hatch(c){
  let born = 0, lost = 0, first = null; const R = ROLES[c.role];
  for (const e of c.eggs){
    if (fishes.length >= MAX){ lost++; continue; }
    const k = addFish({ name: pickName(), gender: e.gender, inherit: e.inherit, species: c.species, role: c.role, eggSp: c.eggSp ?? null, diet: c.diet || null, genes: e.genes, len: e.len, age: 0, energy: 65, gen: c.gen, motherId: c.momId, fatherId: c.dadId, mutated: e.mutated, sterile: rollSterile(c.species),
      pos: c.pos.clone().add(new THREE.Vector3(rand(-1, 1), .5 + rand(0, 1), rand(-1, 1))) }, e.fd);
    if (!k) { lost++; continue; } first = first || k;
    if (e._urls) k._urls = e._urls;
    born++; if (k.sterile) c.nSterile = (c.nSterile || 0) + 1; D.stat('hatched'); if (k.mutated) D.stat('mutants'); if (c.hybrid) D.stat('hybrids'); D.setMax('gen', k.gen);
    pop('🐣', k.pos.clone(), 1);
  }
  D.setMax('oceanPop', fishes.length);
  log(`🐣 ไข่ของ ${c.momName} × ${c.dadName} ฟักแล้ว ${born} ตัว ${R.ico}${c.nSterile ? ` 🚫 เป็นหมัน ${c.nSterile} ตัว` : ''}${c.eggs.some(e => e.mutated) ? ' ✨ มีตัวกลายพันธุ์!' : ''}${lost ? ` (ทะเลเต็ม ไข่ฝ่อ ${lost} ฟอง)` : ''}`);
  if (P.f && first && (c.momId === P.f.id || c.dadId === P.f.id)) toast(`🐣 ลูกของคุณฟักแล้ว ${born} ตัว${c.nSterile ? ` (🚫 เป็นหมัน ${c.nSterile} ตัว)` : ''}! ลูกจะว่ายตามคุณ · กด 👶 เลี้ยงลูก เพื่อเรียกมาป้อนอาหาร`, null, 8000);
  else if (c.paired && first) toast(`🐣 ลูกของ <b>${esc(c.momName)}</b> × <b>${esc(c.dadName)}</b> ฟักแล้ว ${born} ตัว${c.nSterile ? ` · 🚫 เป็นหมัน ${c.nSterile} ตัว` : ''}`, { label: '🎥 ดูลูก', fn: () => { select(first); frame1(first); setFollow(true); } });
  removeClutch(c); if (c.hybrid && born) nameHybrid(c.species);
  if ($('eggModal').style.display === 'flex') renderEggs();
}
function updateWorld(dt, dd){
  updateSpawns(dt);
  for (const c of [...clutches]){ c.t += dd; c.mesh.rotation.y += dt*.05; if (c.t >= c.hatchAt) hatch(c); }
  for (const p of patches) p.b = clamp(p.b + (.7*p.b*(1 - p.b) + .06)*dd, 0, 1);   // algae regrows by itself, even after being grazed bare
  // a lush bed spreads: now and then it sprouts a new bed nearby
  if (patches.length < MAX_PATCH) for (const p of [...patches]){
    if (p.b < .8 || Math.random() > .15*dd) continue;
    const a = rand(0, 6.3), r = rand(10, 18), x = clamp(p.x + Math.cos(a)*r, -BOUND, BOUND), z = clamp(p.z + Math.sin(a)*r, -BOUND, BOUND);
    if (patches.some(q => Math.hypot(q.x - x, q.z - z) < 8)) continue;
    addPatch(x, z, .12); log('🌱 สาหร่ายแตกดงใหม่เอง'); if (patches.length >= MAX_PATCH) break;
  }
  for (let i = items.length - 1; i >= 0; i--){ const it = items[i], fl = seabed(it.pos.x, it.pos.z) + .15;
    if (it.pos.y > fl) it.pos.y = Math.max(fl, it.pos.y - dt*(it.type === 'food' ? 1.2 : 2.5));
    it.t += dd; if (it.type === 'carrion') it.mesh.material.opacity = clamp(1 - it.t/it.life, .15, 1);
    if (it.t > it.life) removeItem(it); }
}

/* ===================== ⚖️ balance of the food chain ===================== */
function balance(){
  let H = 0, Sm = 0, B = 0, hungry = 0;
  for (const f of fishes){ if (f.role === 'herb') H++; else if (f.role === 'small') Sm++; else B++; if (f.energy < 30) hungry++; }
  const algae = patches.length ? patches.reduce((a, p) => a + p.b, 0)/patches.length : 0;
  const is = []; let score = 100;
  const add = (pen, ico, t, tip) => { score -= pen; is.push({ ico, t, tip, pen, bad: pen >= 25 }); };
  if (!H) add(45, '⛔', 'ไม่มีปลากินพืชเลย ห่วงโซ่ขาดที่ฐาน', 'สร้างปลากินพืช/สาหร่าย/ซาก เป็นคู่ ♂♀ ให้ออกลูกได้');
  if (!Sm) add(40, '⛔', 'ไม่มีปลากินเนื้อขนาดเล็ก ห่วงโซ่ขาดตรงกลาง', B ? 'นักล่าใหญ่จะอดตาย สร้างปลากินเนื้อเล็กเป็นคู่' : 'ปลากินพืชจะเพิ่มจนสาหร่ายหมด');
  if (!B) add(32, '⚠️', 'ยังไม่มีนักล่าใหญ่ ห่วงโซ่ยังไม่ครบ 3 ชั้น', 'สร้างปลากินเนื้อขนาดใหญ่อย่างน้อย 1 คู่');
  if (H && Sm && H < Sm*2.5) add(25, '⚠️', `ผู้ล่ามากเกินไป: ปลากินพืช ${H} ตัว ควรมีอย่างน้อย ${Math.ceil(Sm*2.5)} ตัว`, 'เพิ่มปลากินพืช หรือ 🎣 จับปลากินเนื้อเล็กออกบ้าง');
  if (H && Sm && H > Sm*10) add(12, '⚠️', 'ปลากินพืชมากเกินไปเมื่อเทียบกับผู้ล่า', 'เพิ่มปลากินเนื้อเล็ก หรือ 🎣 จับปลากินพืชออก');
  if (Sm && B && Sm < B*2) add(25, '⚠️', `นักล่าใหญ่มากเกินไป: ปลากินเนื้อเล็ก ${Sm} ตัว ควรมีอย่างน้อย ${B*2} ตัว`, 'เพิ่มปลากินเนื้อเล็ก 🪸 วางปะการังให้ปลาเล็กซ่อน หรือ 🎣 จับนักล่าใหญ่ออก');
  if (H >= herbCap()) add(0, '🌿', `ปลากินพืชเต็มความจุของสาหร่ายแล้ว (${H}/${herbCap()} ตัว) จึงไม่ออกลูกเพิ่ม`, '🌿 ปลูกสาหร่ายเพิ่มเพื่อให้ทะเลเลี้ยงปลากินพืชได้มากขึ้น');
  if (algae < .25) add(18, '🍂', `สาหร่ายเหลือน้อย (${Math.round(algae*100)}%)`, '🌿 ปลูกสาหร่ายเพิ่ม 🍤 โปรยอาหาร หรือให้มีผู้ล่ามาคุมจำนวนปลากินพืช');
  if (fishes.length && hungry/fishes.length > .35) add(10, '🍽️', `ปลาหิวจัด ${hungry} ตัว`, 'ระวังอดตาย ดูว่าชั้นไหนอาหารไม่พอ');
  score = clamp(Math.round(score), 0, 100);
  bal = { score, issues: is, H, Sm, B, algae, complete: H > 0 && Sm > 0 && B > 0 };
  if (bal.complete) D.setMax('chain', 1);
  return bal;
}
function renderChain(){
  const b = bal, mx = Math.max(1, b.H, b.Sm, b.B), row = (k, n) => { const r = ROLES[k];
    return `<div class="prow2"><span class="pl">${r.ico} ${r.short}</span><div class="pbar"><i style="width:${Math.max(n ? 8 : 0, n/mx*100)}%;background:${r.col}"></i></div><b>${n}</b></div>`; };
  const col = b.score >= 70 ? 'var(--ok)' : b.score >= 40 ? 'var(--acc2)' : 'var(--bad)';
  $('chain').innerHTML = `<div class="ch-h"><b>🔺 ห่วงโซ่อาหาร</b><span class="score" style="background:${col}">${b.score}</span></div>
    ${row('big', b.B)}${row('small', b.Sm)}${row('herb', b.H)}
    <div class="prow2"><span class="pl">🌱 สาหร่าย</span><div class="pbar"><i style="width:${Math.round(b.algae*100)}%;background:#2f9a4a"></i></div><b>${Math.round(b.algae*100)}%</b></div>
    <div class="ch-st">${b.issues.length ? b.issues.slice().sort((x, y) => y.pen - x.pen).slice(0, 3).map(i => `<div class="${i.bad ? 'bad' : ''}">${i.ico} ${i.t}<br><span class="muted">→ ${i.tip}</span></div>`).join('') : '<div class="good">🌿 ระบบนิเวศสมดุลดี!</div>'}</div>
    <div class="muted">สมดุลติดต่อกัน <b>${S.streak}</b> วัน · ประชากร ${fishes.length}/${MAX}</div>`;
}

/* ===================== UI: list, info, tools ===================== */
let listFilter = 'all';
function renderList(){
  $('fishCount').textContent = `${fishes.length}/${MAX}`;
  const order = { big: 0, small: 1, herb: 2 }, list = fishes.filter(f => listFilter === 'all' || f.role === listFilter).sort((a, b) => order[a.role] - order[b.role] || b.len - a.len || a.id - b.id);   // full-grown length: the order stays put while babies grow
  // update the rows in place: rebuilding hundreds of rows with their pictures every second made the game hitch
  const box = $('fishList');
  if (!list.length){ box.innerHTML = '<div class="muted" style="padding:10px">ยังไม่มีปลา กด 🧬 สร้างปลา หรือ 🎲 ปลาตัวอย่าง</div>'; listEls.clear(); return; }
  if (box.firstElementChild && !box.firstElementChild.dataset.id) box.innerHTML = '';
  const keep = new Set(); let prev = null;
  for (const f of list){ keep.add(f.id); let e = listEls.get(f.id);
    if (!e){ const el = document.createElement('div'); el.dataset.id = f.id; el.innerHTML = '<img><div style="flex:1;min-width:0"><div class="nm"></div><div class="sub"></div><div class="bar"><i></i></div></div>';
      e = { el, img: el.firstChild, nm: el.querySelector('.nm'), sub: el.querySelector('.sub'), bar: el.querySelector('i'), t: {} }; listEls.set(f.id, e); }
    const t = e.t, cls = 'fi' + (sel === f || multi.has(f) ? ' sel' : '');
    const nm = `${dietIco(f)} ${esc(f.name)} ${gsym(f.gender)}${f.adult ? '' : ' 🐣'}${f.mutated ? ' ✨' : ''}${f.sterile ? ' 🚫' : ''}`;
    const sub = `${f.species.length ? `<span style="color:${spById(f.species[0])?.color || 'inherit'}">${esc(spName(f.species))}</span> · ` : ''}${fmtLen(f.cur)} · ${STATE_TH[f.state] || ''}`;
    const w = Math.round(f.energy), bg = f.energy > 50 ? 'var(--ok)' : f.energy > 25 ? 'var(--acc2)' : 'var(--bad)';
    if (t.cls !== cls) e.el.className = t.cls = cls;
    if (t.img !== f.thumb) e.img.src = t.img = f.thumb;
    if (t.nm !== nm) e.nm.innerHTML = t.nm = nm;
    if (t.sub !== sub) e.sub.innerHTML = t.sub = sub;
    if (t.w !== w){ t.w = w; e.bar.style.width = w + '%'; }
    if (t.bg !== bg) e.bar.style.background = t.bg = bg;
    const want = prev ? prev.nextSibling : box.firstChild; if (want !== e.el) box.insertBefore(e.el, want); prev = e.el; }
  for (const [id, e] of listEls) if (!keep.has(id)){ e.el.remove(); listEls.delete(id); }
}
const listEls = new Map();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
$('fishList').onclick = e => { const el = e.target.closest('[data-id]'); if (!el) return; const f = fishes.find(x => x.id === +el.dataset.id); if (!f) return; if (multiMode || e.shiftKey || e.ctrlKey || e.metaKey) return toggleMulti(f); select(f); frame1(f); setFollow(true); };
document.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => { listFilter = b.dataset.lf; document.querySelectorAll('[data-lf]').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
// 🎬 jump the camera to the viewing spot: a clear, low view across the reef where fish pass and nest
//    with every panel tucked away so the view is clear (✕ / Esc brings them back)
function watchView(){
  select(null); follow = false; const y = seabed(WATCH.x, WATCH.z);
  ctl.target.set(WATCH.x, y + 3, WATCH.z); cam.position.set(WATCH.x - 16, y + 13, WATCH.z + 13);   /* above the reef rocks, looking down across it */ ctl.update();
  document.body.classList.add('watching');
}
const endWatch = () => document.body.classList.remove('watching');
$('watchBtn').onclick = watchView; $('watchX').onclick = endWatch;
addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('watching')) endWatch(); });
function frame1(f){ const d = Math.max(f.cur*2.2, 3) + 2; const dir = cam.position.clone().sub(ctl.target).normalize(); ctl.target.copy(f.pos); cam.position.copy(f.pos).addScaledVector(dir, d); ctl.update(); }
function select(f){ sel = f; multi.clear(); if (!f) follow = false; renderInfo(); renderList(); }
/* ☑️ many fish at once: Shift/Ctrl-click, the ☑️ button, or "select all" */
const multi = new Set(); let multiMode = false;
function setMulti(list){ multi.clear(); for (const f of list) multi.add(f); sel = null; follow = false;
  if (multi.size === 1){ const o = [...multi][0]; multi.clear(); return select(o); } renderInfo(); renderList(); }
function toggleMulti(f){ const cur = multi.size ? [...multi] : sel ? [sel] : []; const i = cur.indexOf(f); if (i >= 0) cur.splice(i, 1); else cur.push(f); if (!cur.length) return select(null); setMulti(cur); }
function setMultiMode(v){ multiMode = v; $('mmBtn').classList.toggle('on', v); }
$('mmBtn').onclick = () => { setMultiMode(!multiMode); if (multiMode) toast('☑️ คลิกปลาทีละตัวเพื่อเลือก/เลิกเลือก (หรือกด Shift/Ctrl ค้างแล้วคลิก)', null, 4000); };
$('allBtn').onclick = () => setMulti(fishes.filter(f => listFilter === 'all' || f.role === listFilter));
function renderGroup(){
  const box = $('info'), L = [...multi]; box.style.display = 'block';
  const cnt = k => L.filter(f => f.role === k).length, m = L.filter(f => f.gender === 'm').length;
  box.innerHTML = `<div class="hdr" style="justify-content:space-between"><b style="font-size:16px">☑️ เลือกไว้ ${L.length} ตัว</b><span class="muted">🦈${cnt('big')} 🐟${cnt('small')} 🌿${cnt('herb')} · ♂${m} ♀${L.length - m}</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:3px;margin:8px 0;max-height:120px;overflow:auto">${L.map(f => `<img src="${f.thumb}" data-gid="${f.id}" title="${esc(f.name)} (คลิกเพื่อเอาออก)" style="width:54px;height:27px;object-fit:contain;background:rgba(0,0,0,.3);border-radius:6px;cursor:pointer">`).join('')}</div>
    <div class="kv"><span>🍽️ เปลี่ยนอาหาร</span><select id="gRole"><option value="">— เลือก —</option>${Object.entries(ROLES).map(([k, r]) => `<option value="${k}">${r.ico} ${r.n}</option>`).join('')}</select>
    <span>📏 ขนาด</span><span><button class="sm" id="gSmall">➖ เล็กลง</button> <button class="sm" id="gBig">➕ ใหญ่ขึ้น</button></span></div>
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button id="gLook">🎥 ดูทั้งกลุ่ม</button><button id="gCatch" class="warm">🎣 จับขึ้นทั้งหมด</button><button id="gX">✕ เลิกเลือก</button></div>`;
  box.querySelectorAll('[data-gid]').forEach(im => im.onclick = () => toggleMulti(fishes.find(f => f.id === +im.dataset.gid)));
  $('gRole').onchange = e => { const r = e.target.value; if (!r) return; for (const f of L){ f.setRole(r); const a = archive.get(f.id); if (a) a.role = r; }
    log(`🍽️ เปลี่ยน ${L.length} ตัวเป็น${ROLES[r].n}`); toast(`🍽️ ${L.length} ตัวเป็น ${ROLES[r].ico} ${ROLES[r].n} แล้ว`); balance(); renderChain(); renderGroup(); renderList(); save(); };
  const scale = k => { for (const f of L){ f.len = clamp(+(f.len*k).toFixed(2), f.R.len[0], f.R.len[1]); f.updateScale(); D.setMax('giant', f.len); } renderList(); };
  $('gSmall').onclick = () => scale(.85); $('gBig').onclick = () => scale(1.18);
  $('gLook').onclick = () => { const c = new THREE.Vector3(); for (const f of L) c.add(f.pos); c.divideScalar(L.length); let r = 3; for (const f of L) r = Math.max(r, f.pos.distanceTo(c) + f.cur);
    const dir = cam.position.clone().sub(ctl.target).normalize(); ctl.target.copy(c); cam.position.copy(c).addScaledVector(dir, Math.min(110, r*1.8 + 4)); ctl.update(); };
  $('gCatch').onclick = async () => { if (!await uiConfirm(`🎣 จับปลาที่เลือกไว้ ${L.length} ตัวขึ้นจากทะเล?\nจะหายไปจากทะเลถาวร`)) return;
    for (const f of L) if (fishes.includes(f)){ pop('🎣', f.pos.clone(), f.cur*.5); D.stat('catch'); removeFish(f, 'caught'); }
    log(`🎣 จับปลาขึ้นจากทะเล ${L.length} ตัว`); toast(`🎣 จับขึ้นแล้ว ${L.length} ตัว`); select(null); balance(); renderChain(); save(); };
  $('gX').onclick = () => select(null);
}
// a marker over every chosen fish
const mPool = [];
function updateMarkers(){
  let i = 0;
  for (const f of multi){ let m = mPool[i]; if (!m){ m = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTex, depthTest: false })); m.renderOrder = 10; scene.add(m); mPool.push(m); }
    const k = clamp(cam.position.distanceTo(f.pos)*.025, .25, 4); m.visible = true; m.scale.setScalar(k); m.position.copy(f.pos); m.position.y += f.cur*.3 + (S.labels ? clamp(cam.position.distanceTo(f.pos)*.028, .25, 3)*1.4 : 0) + .5; i++; }
  for (; i < mPool.length; i++) mPool[i].visible = false;
}
function setFollow(v){ follow = v && !!sel; renderInfo(); }
function renderInfo(){
  const box = $('info'); if (multi.size > 1) return renderGroup(); if (!sel){ box.style.display = 'none'; return; }
  const f = sel, R = f.R; box.style.display = 'block';
  box.innerHTML = `<div class="hdr"><img src="${f.thumb}"><div><input type="text" id="inName" value="${esc(f.name)}" maxlength="20" style="width:150px;font-weight:700"> ${gsym(f.gender)}<div class="muted">${esc(spName(f.species))} · รุ่น ${f.gen}${f.mutated ? ' ✨' : ''}</div></div></div>
    <div class="kv"><span>🍽️ อาหาร</span><select id="inRole">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${k === f.role ? 'selected' : ''}>${r.ico} ${r.n}</option>`).join('')}</select>
    ${f.diet ? `<span>🧪 กินได้</span><span>${dietLabel(f.diet)}</span>` : ''}<span>⚡ พลังงาน</span><span id="inEn"></span><span>📍 ตอนนี้</span><span id="inSt"></span><span>🎂 อายุ</span><span id="inAge"></span><span>🧬 ได้รับ</span><span>${f.inherit ? Object.entries(f.inherit).map(([p, w]) => `<span class="chip">${PART_TH[p]}: ${w}</span>`).join('') : '<span class="muted">ปลาที่คุณสร้าง</span>'}</span><span>💕 คู่</span><span>${(() => { const p = f.partnerId != null && fishes.find(o => o.id === f.partnerId); return p ? `${esc(p.name)} ${gsym(p.gender)}` : '<span class="muted">ยังไม่มี (หาคู่เองตามธรรมชาติ)</span>'; })()}</span>
    ${dietOf(f).some(k => k !== 'herb') ? `<span>🎯 ล่าได้</span><span>${f.kills} ตัว</span>` : ''}
    <span>📏 โตเต็มที่</span><span><b id="inLenT">${fmtLen(f.len)}</b><input type="range" id="inLen" min="${sliderFromLen(R.len[0])}" max="${sliderFromLen(R.len[1])}" value="${sliderFromLen(f.len)}" style="width:100%"></span></div>
    <canvas id="inCmp" width="300" height="120" style="width:100%;border-radius:10px;margin-top:6px"></canvas>
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button id="inPlay" class="warm" title="ควบคุมปลาตัวนี้เอง: ว่าย วิ่ง กิน นอน ผสมพันธุ์ เลี้ยงลูก">🎮 สวมบทบาท</button><button id="inFol" class="${follow ? 'on' : ''}">🎥 ติดตาม</button><button id="inEdit">✏️ แก้ไข</button><button id="inShape">🫧 ปั้นทรงตัว</button><button id="inCopy">🎨 ใช้เป็นแบบ</button><button id="inShare">📤 แชร์</button><button id="inPair" class="pink">💕 จับคู่</button><button id="inSpSet" title="ตั้งค่าสายพันธุ์">📘 พันธุ์</button><button id="inSp" title="เลือกปลาพันธุ์นี้ทุกตัว">☑️ ทั้งพันธุ์</button><button id="inCatch" class="warm">🎣 จับขึ้น</button><button id="inX">✕</button></div>
    <div style="display:flex;gap:6px;margin-top:8px;align-items:center;flex-wrap:wrap"><button id="inBreed" class="pink">🐣 ขยายพันธุ์ทันที</button> + <input type="number" id="inBreedN" min="1" max="50" value="${S.instN || 5}" style="width:58px"> ตัว <span class="muted">(สูงสุด 50 · กับคู่ที่จับไว้ ถ้าต่างพันธุ์ได้ลูกผสม)</span></div>`;
  liveInfo(); cmpDraw();
  $('inName').onchange = e => { f.name = e.target.value.trim() || f.name; const a = archive.get(f.id); if (a) a.name = f.name; renderList(); };
  $('inRole').onchange = e => { f.setRole(e.target.value); const a = archive.get(f.id); if (a) a.role = f.role; log(`🍽️ ${f.name} เปลี่ยนเป็น${f.R.n}`); balance(); renderChain(); renderInfo(); renderList(); };
  $('inLen').oninput = e => { f.len = clamp(+lenFromSlider(+e.target.value).toFixed(2), R.len[0], R.len[1]); f.updateScale(); $('inLenT').textContent = fmtLen(f.len); cmpDraw(); };
  $('inLen').onchange = () => D.setMax('giant', f.len);
  $('inFol').onclick = () => setFollow(!follow);
  $('inPlay').onclick = () => playAs(f);
  $('inCopy').onclick = () => editor.openFrom({ fd: f.fd, prof: f.fd.prof, hprof: f.fd.hprof, swim: f.fd.swim, hue: f.genes.hue, speciesId: f.species[0], role: f.role, len: f.len });
  $('inShare').onclick = () => shareFish(f);
  $('inEdit').onclick = () => { setTool(null); editor.openFrom({ fd: f.fd, prof: f.fd.prof, hprof: f.fd.hprof, swim: f.fd.swim, hue: f.genes.hue, speciesId: f.species[0], role: f.role, len: f.len,
    edit: { fish: f, name: f.name, gender: f.gender, same: fishes.filter(o => o.fd === f.fd).length } }); };
  $('inShape').onclick = () => { const same = fishes.filter(o => o.fd === f.fd);
    openSculpt({ fd: f.fd, hue: f.genes.hue, name: f.name, same: same.length, onSave: (prof, all, hprof) => {
      const fd = { ...f.fd, prof, hprof }, list = all ? same : [f];
      for (const o of list){ o.fd = fd; o._urls = [...o.urls().slice(0, 4), shapeStr(fd)]; o.reMesh(); }
      log(`🫧 ปั้นทรงตัว ${f.name}${list.length > 1 ? ` และตัวที่หน้าตาเหมือนกัน (${list.length} ตัว)` : ''}`); toast(`🫧 ปั้นทรง <b>${esc(f.name)}</b> แล้ว${list.length > 1 ? ` (${list.length} ตัว)` : ''}`); save(); } }); };
  $('inPair').onclick = () => openPair(f);
  $('inSpSet').onclick = () => f.species.length > 1 ? openSpecies(null, spKey(f.species)) : openSpecies(spById(f.species[0]));
  $('inSp').onclick = () => setMulti(fishes.filter(o => o.species.join() === f.species.join()));
  $('inCatch').onclick = () => catchFish(f);
  $('inBreed').onclick = () => instantBreed(f, +$('inBreedN').value);
  $('inX').onclick = () => select(null);
}
function cmpDraw(){ const f = sel; if (!f) return; const img = new Image(); img.onload = () => sel === f && $('inCmp') && drawSizeCompare($('inCmp'), img, f.cur); img.src = f.thumb; }
function liveInfo(){ if (!sel || !$('inEn')) return; const f = sel;
  $('inEn').innerHTML = `<div class="bar" style="display:inline-block;width:110px;vertical-align:middle"><i style="width:${f.energy}%;background:${f.energy > 50 ? 'var(--ok)' : f.energy > 25 ? 'var(--acc2)' : 'var(--bad)'}"></i></div> ${Math.round(f.energy)}${f.energy < 30 ? ' 😵 หิวจัด' : ''}`;
  $('inSt').textContent = (STATE_TH[f.state] || '') + (f.state === 'hunt' && f.prey ? ` → ${f.prey.name}` : '') + ` · ลึก ${Math.round(-f.pos.y)} ม.`;
  $('inAge').textContent = `${f.age.toFixed(1)} / ~${Math.round(f.life)} วัน · ${f.adult ? 'โตเต็มวัย' : 'ลูกปลา 🐣'}${f.sterile ? ' · 🚫 เป็นหมัน (ลูกผสม)' : ''}${f.gender === 'f' && f.adult && canBreedMore(f) ? ` · ออกลูกได้อีกใน ${Math.max(0, breedCool(f) - (S.day - f.lastBred)).toFixed(1)} วัน` : ''}${breedLimit(f) ? ` · 💞 ผสมพันธุ์แล้ว ${f.broods || 0}/${breedLimit(f)} ครั้ง` : ''}`; }
// 🐣 instant breeding: babies of this fish's species appear right next to it (mate: its partner, else the nearest fish of the
//    same species and other sex, else itself). Does not count against the lifetime limit
function instantBreed(f, n){
  n = clamp(Math.round(n || 1), 1, 50); S.instN = n;
  const room = MAX - fishes.length; if (room <= 0) return toast(`🌊 ทะเลเต็มแล้ว (${MAX} ตัว)`);
  const key = f.species.join(), want = f.gender === 'f' ? 'm' : 'f', pt = f.partnerId != null && fishes.find(o => o.id === f.partnerId);
  let mate = pt || null, bd = 1e9; if (!mate) for (const o of fishes) if (o !== f && o.gender === want && o.species.join() === key){ const d = o.pos.distanceTo(f.pos); if (d < bd){ bd = d; mate = o; } }
  mate = mate || f; const mom = f.gender === 'f' ? f : mate.gender === 'f' ? mate : f, dad = mom === f ? mate : f, R = mom.R, k = Math.min(n, room);
  const st = [mom, dad].find(x => x.sterile); if (st) return toast(`🚫 <b>${esc(st.name)}</b> เป็นหมัน (ลูกผสม) มีลูกไม่ได้`);
  const hybrid = mom.species.join() !== dad.species.join(), sp = hybrid ? [...new Set([...mom.species, ...dad.species])].sort((a, b) => a - b) : f.species.slice(), diet = childDiet(mom, dad);
  let first = null;
  for (let i = 0; i < k; i++){
    const gender = Math.random() < .5 ? 'm' : 'f';
    let res = null; try { res = breedData(mom, dad, { gender, pick: partPlan(mom, dad, gender) }); } catch (e){ console.warn(e); }
    const b = addFish({ name: pickName(), gender, inherit: res?.inherit || null, species: sp, role: mom.role, eggSp: momLine(mom), diet, genes: res?.genes || { ...(gender === 'm' ? dad : mom).genes },
      len: +clamp((mom.role === dad.role ? (mom.len + dad.len)/2 : mom.len)*rand(.9, 1.1), R.len[0], R.len[1]).toFixed(2), age: 0, energy: 70, gen: Math.max(mom.gen, dad.gen) + 1, motherId: mom.id, fatherId: dad.id, mutated: !!res?.mutated, sterile: rollSterile(sp),
      pos: f.pos.clone().add(new THREE.Vector3(rand(-1.5, 1.5), rand(-.5, 1), rand(-1.5, 1.5))) }, res?.fd || (gender === 'm' ? dad : mom).fd);
    if (!b) break; first = first || b; D.stat('hatched'); if (hybrid) D.stat('hybrids'); D.setMax('gen', b.gen);
  }
  pop('🐣', f.pos.clone(), f.cur*.6 + .5); D.setMax('oceanPop', fishes.length);
  if (hybrid) nameHybrid(sp);
  log(`🐣 ${R.ico} ${f.name} ขยายพันธุ์ทันที ${k} ตัว (${spName(sp)})`);
  toast(`🐣 ได้ลูก <b>${esc(spName(sp))}</b> ${k} ตัว${k < n ? ` (ทะเลเต็ม ได้แค่ ${k})` : ''}`);
  renderInfo(); renderList(); balance(); renderChain(); save();
}

async function catchFish(f){
  if (!await uiConfirm(`🎣 จับ ${f.name} (${f.R.n}) ขึ้นจากทะเล?\nจะหายไปจากทะเลถาวร`)) return;
  pop('🎣', f.pos.clone(), f.cur*.5); log(`🎣 จับ ${f.R.ico} ${f.name} ขึ้นจากทะเล`); D.stat('catch'); removeFish(f, 'caught'); renderList(); balance(); renderChain(); save();
}

// tools that act on a spot of the sea floor or a fish
const TOOLS = { food: ['🍤 โปรยอาหาร', 'คลิกที่พื้นทะเลเพื่อโปรยอาหาร 8 เม็ด (ปลากินพืชกินได้)'], plant: ['🌿 ปลูกสาหร่าย', `คลิกที่พื้นทะเลเพื่อปลูกดงสาหร่ายใหม่ (สูงสุด ${MAX_PATCH} ดง)`], catch: ['🎣 จับปลา', 'คลิกที่ปลาเพื่อจับขึ้นจากทะเล'], coral: ['🪸 วางปะการัง', `คลิกพื้นทะเลเพื่อวางแนวปะการัง ที่ซ่อนตัวของปลาเล็กเวลานักล่ามา (สูงสุด ${MAX_CORAL} แห่ง) · คลิกปะการังที่วางไว้เพื่อเก็บออก`] };
function setTool(t){ tool = tool === t ? null : t; document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
  $('toolPanel').style.display = tool ? 'flex' : 'none'; if (tool){ $('toolName').textContent = TOOLS[tool][0]; $('toolHint').textContent = TOOLS[tool][1]; } }
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
$('toolDone').onclick = () => setTool(null);
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let down = null;
R.domElement.addEventListener('pointerdown', e => { if (aq.active) return; down = [e.clientX, e.clientY, e.button]; });
R.domElement.addEventListener('pointerup', e => {
  if (aq.active) return;
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  if (e.button === 2){ if (tool) setTool(null); return; }
  if (e.button !== 0) return;
  ndc.set(e.clientX/innerWidth*2 - 1, -e.clientY/innerHeight*2 + 1); ray.setFromCamera(ndc, cam);
  if (P.f){ playTap(); return; }
  if (tool === 'food' || tool === 'plant' || tool === 'coral'){
    const h = ray.intersectObject(seabedMesh, false)[0]; if (!h) return;
    const p = h.point; if (Math.abs(p.x) > BOUND + 5 || Math.abs(p.z) > BOUND + 5) return toast('ไกลเกินไป ลองคลิกใกล้ ๆ ฝูงปลา');
    if (tool === 'coral'){
      const near = corals.find(c => Math.hypot(c.x - p.x, c.z - p.z) < 6);
      if (near){ removeCoral(near); toast('🪸 เก็บปะการังออกแล้ว'); save(); return; }
      if (corals.length >= MAX_CORAL) return toast(`วางปะการังครบ ${MAX_CORAL} แห่งแล้ว (คลิกที่ปะการังเดิมเพื่อเก็บออก)`);
      if (REEFS.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 10) || corals.some(c => Math.hypot(c.x - p.x, c.z - p.z) < 10)) return toast('ใกล้แนวปะการังเดิมเกินไป ลองที่อื่น');
      addCoral(p.x, p.z); D.stat('coral'); log('🪸 วางแนวปะการังใหม่'); toast('🪸 วางปะการังแล้ว ปลาเล็กจะหนีมาซ่อนตรงนี้เวลานักล่ามา'); save(); return;
    }
    if (tool === 'food'){ for (let i = 0; i < 8; i++) addItem('food', new THREE.Vector3(p.x + rand(-2.5, 2.5), Math.min(-1, p.y + rand(8, 12)), p.z + rand(-2.5, 2.5)), 22); D.stat('feed'); }
    else { if (patches.length >= MAX_PATCH) return toast(`มีดงสาหร่ายครบ ${MAX_PATCH} ดงแล้ว`); if (patches.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 8)) return toast('ใกล้ดงเดิมเกินไป ลองที่อื่น');
      addPatch(p.x, p.z, .25); D.stat('plant'); log('🌿 ปลูกดงสาหร่ายใหม่'); toast('🌿 ปลูกสาหร่ายแล้ว ค่อย ๆ โตขึ้นทุกวัน'); }
    return;
  }
  const hits = ray.intersectObjects(fishes.flatMap(f => f.f.ms), false);
  for (const h of hits){ const f = h.object.userData.fish; if (!f) continue;
    if (h.uv){ const px = clamp(Math.round(h.uv.x*511), 0, 511), py = clamp(Math.round((1 - h.uv.y)*255), 0, 255), q = py*512 + px; if (Math.max(f.fd.imgData.data[q*4+3], f.fd.finData ? f.fd.finData.data[q*4+3] : 0) < 40) continue; }
    if (tool === 'catch') return catchFish(f);
    return multiMode || e.shiftKey || e.ctrlKey || e.metaKey ? toggleMulti(f) : select(f); }
  const eh = ray.intersectObjects(clutches.map(c => c.mesh), true)[0]; if (eh && !tool) return openEggs(eh.object.userData.clutch);
  if (!tool && !multiMode) select(null);
});
R.domElement.addEventListener('contextmenu', e => e.preventDefault());
// keyboard swim
const keys = new Set();
addEventListener('keydown', e => { if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return; keys.add(e.key.toLowerCase());
  if (e.key === 'Escape'){ setTool(null); if (multiMode) setMultiMode(false); document.querySelectorAll('.modal').forEach(m => m.style.display = 'none'); } });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('resize', () => { cam.aspect = innerWidth/innerHeight; cam.updateProjectionMatrix(); R.setSize(innerWidth, innerHeight); });
document.addEventListener('click', e => { const c = e.target.closest('[data-close]'); if (c) c.closest('.modal').style.display = 'none'; });

// speed / creative / labels / log / help
function setSpeed(i){ S.speed = i; document.querySelectorAll('[data-sp]').forEach(b => b.classList.toggle('on', +b.dataset.sp === i)); }
document.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => setSpeed(+b.dataset.sp));
$('creative').onchange = e => { S.creative = e.target.checked; log(S.creative ? '🎨 เปิดโหมดอิสระ: ไม่มีใครหิว ไม่มีการล่า ไม่มีใครตาย' : '🌊 กลับสู่ห่วงโซ่อาหารจริง'); toast(S.creative ? '🎨 โหมดอิสระ: ปลาไม่หิว ไม่ล่ากัน ไม่ตาย' : '🌊 ห่วงโซ่อาหารทำงานแล้ว ดูแลให้สมดุลนะ'); save(); };
function setLabels(v){ S.labels = v; $('lblChk').checked = v; $('lblBtn').classList.toggle('on', !v); $('lblBtn').textContent = v ? '🏷️' : '🚫'; }
$('lblChk').onchange = e => { setLabels(e.target.checked); save(); };
$('lblBtn').onclick = () => { setLabels(!S.labels); toast(S.labels ? '🏷️ แสดงป้ายกินพืช/กินเนื้อ' : '🚫 ซ่อนป้ายกินพืช/กินเนื้อ'); save(); };
addEventListener('keydown', e => { if ((e.key === 'l' || e.key === 'L') && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !aq.active && ![...document.querySelectorAll('.modal')].some(m => m.style.display && m.style.display !== 'none')) $('lblBtn').click(); });
$('logBtn').onclick = () => { const b = $('logBox'); b.style.display = b.style.display === 'block' ? 'none' : 'block'; renderLog(); };
$('helpBtn').onclick = () => $('help').style.display = 'flex';
$('sampleBtn').onclick = () => { const m = $('sampleMenu'); m.style.display = m.style.display === 'flex' ? 'none' : 'flex'; };
document.querySelectorAll('[data-sample]').forEach(b => b.onclick = () => { $('sampleMenu').style.display = 'none'; addSamplePair(b.dataset.sample); });

/* ===================== starters & samples ===================== */
const SAMPLE_SP = { herb: ['ปลาเล็มสาหร่าย', 'ปลาเก็บซาก', 'ปลาแทะหญ้าทะเล'], small: ['ปลานักล่าน้อย', 'ปลาครีบคม', 'ปลาฟันเลื่อย'], big: ['ฉลามหิน', 'ปลาราชันย์', 'ปลายักษ์ครีบดำ'] };
function addSampleSpecies(role, n){
  const s = genSampleFish(), fd = normalizeFish(s.img, s.lbl, s.fin, s.root), R = ROLES[role];
  const names = SAMPLE_SP[role], sp = newSpecies(names[Math.floor(Math.random()*names.length)] + (species.filter(x => x.name.startsWith(names[0].slice(0, 4))).length ? ' ' + S.nextSp : ''));
  const base = R.def*rand(.85, 1.15), out = [];
  for (let i = 0; i < n && fishes.length < MAX; i++){
    const f = addFish({ gender: i % 2 ? 'f' : 'm', species: [sp.id], role, genes: { hue: Math.round(rand(-10, 10)), size: 1, speed: +rand(.9, 1.1).toFixed(2) }, len: +(base*rand(.9, 1.1)).toFixed(2), age: R.adult + rand(0, 1), energy: rand(70, 90), lastBred: S.day - rand(0, R.cool*.8) }, fd);
    if (f){ if (out.length) f._urls = out[0]._urls; else f.urls(); out.push(f); }
  }
  return out;
}
function addSamplePair(role){
  if (fishes.length >= MAX - 1) return toast(`ทะเลเต็มแล้ว (${MAX} ตัว)`);
  const fs = addSampleSpecies(role, 2); if (!fs.length) return;
  log(`🎲 ปล่อย${ROLES[role].n} “${spName(fs[0].species)}” 1 คู่`); toast(`🎲 ${ROLES[role].ico} ปล่อย <b>${esc(spName(fs[0].species))}</b> ♂♀ ลงทะเลแล้ว`);
  select(fs[0]); frame1(fs[0]); D.setMax('speciesN', species.length); renderList(); balance(); renderChain(); save();
}
function starter(){
  for (const [x, z] of [[-30, 20], [25, 28], [32, -24], [-24, -30], [0, 4], [-44, -4], [44, 6], [6, 40], [-10, -46]]) addPatch(x, z, rand(.7, 1));
  addSampleSpecies('herb', 10);
  log('🌊 เริ่มต้นทะเลของฉัน: ปลากินพืช 1 พันธุ์ 10 ตัว — ปล่อยพันธุ์อื่นเพิ่มได้จากปุ่ม 🎲');
}

/* ===================== editor · extras · share ===================== */
// ✏️ an edited drawing replaces a fish that is already in the sea (and, if asked, every fish drawn the same way)
function applyEdit(d){
  const f = d.edit.fish; if (!fishes.includes(f)){ uiAlert('ปลาตัวนี้ไม่อยู่ในทะเลแล้ว'); return false; }
  const list = d.all ? fishes.filter(o => o.fd === f.fd) : [f];
  const sp = d.speciesId ? spById(d.speciesId) : newSpecies(d.newSpeciesName), spChanged = f.species.join() !== String(sp.id);
  let first = null;
  for (const o of list){
    o.fd = d.fd; o.genes = { ...o.genes, hue: 0 }; o._urls = first ? first._urls : null; o.reMesh(); o.thumb = first ? first.thumb : fishThumb(d.fd, 0);
    if (!first){ first = o; o.urls(); }
    if (spChanged) o.species = [sp.id];
    const a = archive.get(o.id); if (a) Object.assign(a, { thumb: o.thumb, species: o.species });
  }
  f.name = d.name;
  if (d.gender === 'm' || d.gender === 'f') if (f.gender !== d.gender){ f.gender = d.gender; const p = f.partnerId != null ? fishes.find(o => o.id === f.partnerId) : null; if (p && p.gender === f.gender){ p.partnerId = null; f.partnerId = null; } }
  if (f.role !== d.role) f.setRole(d.role);
  f.len = clamp(d.len, f.R.len[0], f.R.len[1]); f.updateScale();
  const a = archive.get(f.id); if (a) Object.assign(a, { name: f.name, role: f.role, gender: f.gender });
  log(`✏️ แก้ไข ${f.name}${list.length > 1 ? ` และตัวที่วาดแบบเดียวกัน (${list.length} ตัว)` : ''}`); toast(`✏️ แก้ไข <b>${esc(f.name)}</b> แล้ว${list.length > 1 ? ` (${list.length} ตัว)` : ''}`);
  select(f); renderList(); balance(); renderChain(); save(); return true;
}
const editor = initEditor({
  species: () => species,
  onFinish: d => {
    if (d.edit) return applyEdit(d);
    const n = Math.min(d.count || 1, MAX - fishes.length);
    if (n <= 0){ uiAlert(`ทะเลเต็มแล้ว (สูงสุด ${MAX} ตัว) ลอง 🎣 จับปลาออกก่อน`); return false; }
    const sp = d.speciesId ? spById(d.speciesId) : newSpecies(d.newSpeciesName);
    let first = null;
    for (let i = 0; i < n; i++){
      const g = d.gender === 'r' || n > 1 ? (n > 1 ? (i % 2 ? 'f' : 'm') : (Math.random() < .5 ? 'm' : 'f')) : d.gender;
      const f = addFish({ name: i ? pickName() : d.name, gender: g, species: [sp.id], role: d.role, genes: { hue: i ? Math.round(rand(-8, 8)) : 0, size: 1, speed: +rand(.85, 1.15).toFixed(2) }, len: +(d.len*(i ? rand(.92, 1.08) : 1)).toFixed(2), age: ROLES[d.role].adult, energy: 85,
        pos: new THREE.Vector3(ctl.target.x + rand(-3, 3), ctl.target.y + rand(-1, 1), ctl.target.z + rand(-3, 3)) }, d.fd);
      if (f){ if (first) f._urls = first._urls; else { first = f; f.urls(); } }
    }
    D.stat('made', n); D.setMax('speciesN', species.length); D.setMax('giant', d.len); D.setMax('oceanPop', fishes.length);
    log(`🧬 สร้าง ${ROLES[d.role].ico} ${d.name}${n > 1 ? ` และพวกอีก ${n - 1} ตัว` : ''} พันธุ์${sp.name}`); toast(`🧬 ${ROLES[d.role].ico} <b>${esc(d.name)}</b>${n > 1 ? ` ×${n}` : ''} ว่ายลงทะเลแล้ว!`);
    if (first){ select(first); frame1(first); } renderList(); balance(); renderChain(); save(); return true;
  },
});
$('drawBtn').onclick = () => { setTool(null); editor.open(); };
const D = { stat: () => {}, setMax: () => {} };
const extras = initExtras({
  getView: () => ({ render: () => R.render(scene, cam), canvas: R.domElement, subject: sel ? sel.name : '' }),
  dayNum, creative: () => S.creative, toast, log, species: () => species, archive: () => [...archive.values()], oceanRecs: () => fishes, speciesName: ids => spName(ids || []),
  chain: () => bal, streak: () => S.streak,
  importFish: async o => {
    if (fishes.length >= MAX){ toast(`ทะเลเต็มแล้ว (${MAX} ตัว)`); return null; }
    const fd = await fdFromURLs(o.img, o.lbl, o.fin, o.root, o.prof);
    const spIds = (o.species || []).map(n => (species.find(s => s.name === n) || newSpecies(n)).id); if (!spIds.length) spIds.push(newSpecies('พันธุ์' + o.name).id);
    const role = ROLES[o.role] ? o.role : 'herb';
    const f = addFish({ name: o.name, gender: o.gender, species: spIds, genes: o.genes, role, len: o.len || ROLES[role].def, age: ROLES[role].adult, energy: 85 }, fd);
    log(`📥 นำเข้า ${f.name} จากเพื่อน`); toast(`📥 ${f.R.ico} <b>${esc(f.name)}</b> มาถึงทะเลแล้ว!`); select(f); frame1(f); renderList(); save(); return true;
  },
});
D.stat = (k, n) => extras.stat(k, n); D.setMax = (k, v) => extras.setMax(k, v);
function shareFish(f){
  const [img, lbl, fin, root, prof] = f.urls();
  extras.share({ kind: 'fish', name: f.name, thumb: f.thumb, gender: f.gender, len: f.len, speciesName: `${f.R.ico} ${spName(f.species)}`,
    code: { t: 'fish', name: f.name, gender: f.gender, genes: f.genes, len: f.len, role: f.role, species: f.species.map(id => spById(id)?.name).filter(Boolean), img, lbl, fin, root, ...(prof ? { prof } : {}) } });
}
$('bookBtn').onclick = () => extras.openBook(); $('starTxt').onclick = () => extras.openBook('ach');
$('photoBtn').onclick = () => { setTool(null); extras.openPhoto(); };
$('bookImport').onclick = () => extras.openImport();

/* ===================== 💕 pairing (like the tank version: you decide what the babies look like) ===================== */
// which parent gives each part: same species → the parent of the baby's sex (no randomness);
// cross-species → the plan chosen in the pairing window (default: by sex too)
const PARTS = [1, 2, 3, 4];
function partPlan(mom, dad, gender){
  const bySex = Object.fromEntries(PARTS.map(p => [p, gender === 'm' ? 'dad' : 'mom']));
  if (mom.species.join() === dad.species.join()) return bySex;
  const pl = mom.breedPlan?.mate === dad.id ? mom.breedPlan.parts : dad.breedPlan?.mate === mom.id ? dad.breedPlan.parts : null;
  return pl || bySex;
}
const spChips = ids => ids.map(id => { const s = spById(id); return `<span class="chip" style="background:${s ? s.color + '44' : '#555'};border:1px solid ${s ? s.color : '#777'}">${s ? esc(s.name) : '(ลบแล้ว)'}</span>`; }).join('') + (ids.length > 1 ? '<span class="chip">🧬 ลูกผสม</span>' : '');
const PM = { m: null, f: null, plan: null };
function openPair(pre){ PM.m = PM.f = null; PM.plan = null; if (pre) PM[pre.gender] = pre; $('pairModal').style.display = 'flex'; renderPair(); }
function blockers(f){ const b = []; if (f.sterile) b.push('🚫 เป็นหมัน');
  if (!f.adult) b.push('🐣 ยังไม่โตเต็มวัย'); if (f.energy <= (f.gender === 'f' ? 50 : 40)) b.push('🍽️ หิว');
  if (S.day - f.lastBred < f.R.cool*(f.gender === 'f' ? 1 : .5)) b.push('⏳ พักฟื้น'); return b; }
function pairCard(f){
  const other = PM[f.gender === 'm' ? 'f' : 'm'], wrongRole = other && dietOf(other).join() !== dietOf(f).join(), bl = blockers(f), mate = f.partnerId != null && fishes.find(o => o.id === f.partnerId);
  return `<div class="pc ${PM[f.gender] === f ? 'sel' : ''} ${!f.adult ? 'dis' : ''}" data-id="${f.id}"><img src="${f.thumb}"><div style="min-width:0">
    <b>${f.R.ico} ${esc(f.name)}</b><div>${spChips(f.species)}</div>
    <div class="muted">${fmtLen(f.len)}${mate ? ' · 💍' + esc(mate.name) : ''}${wrongRole ? ' · 🧪 กินคนละแบบ (ผสมข้ามได้)' : bl.length ? ' · ' + bl.join(', ') : ' · พร้อม ✓'}</div></div></div>`;
}
function renderPair(){
  const all = [...fishes].sort((a, b) => (b.adult - a.adult) || a.R.lv - b.R.lv);
  $('pmM').innerHTML = all.filter(f => f.gender === 'm').map(pairCard).join('') || '<div class="muted">ยังไม่มีตัวผู้</div>';
  $('pmF').innerHTML = all.filter(f => f.gender === 'f').map(pairCard).join('') || '<div class="muted">ยังไม่มีตัวเมีย</div>';
  const { m, f } = PM, mid = $('pmMid');
  const pairs = fishes.filter(x => x.gender === 'f' && x.partnerId != null).map(x => [x, fishes.find(o => o.id === x.partnerId)]).filter(p => p[1]);
  const pairList = `<h3 style="margin:14px 0 4px;text-align:left">💞 คู่ที่จับไว้ (${pairs.length})</h3>${pairs.map(([a, b]) => `<div class="qrow"><img src="${b.thumb}" style="width:48px;height:24px;object-fit:contain"><img src="${a.thumb}" style="width:48px;height:24px;object-fit:contain"><span style="flex:1;text-align:left">${a.R.ico} ${esc(b.name)} ♂ × ${esc(a.name)} ♀<br><span class="muted" style="font-size:11px">${[...blockers(a), ...blockers(b)].join(' · ') || '✅ พร้อมวางไข่'}</span></span><button class="sm" data-plook="${a.id}">🎥</button><button class="sm" data-psplit="${a.id}">💔</button></div>`).join('') || '<div class="muted" style="text-align:left">ยังไม่มี</div>'}`;
  const wire = () => {
    mid.querySelectorAll('[data-plook]').forEach(b => b.onclick = () => { const x = fishes.find(o => o.id === +b.dataset.plook); if (x){ $('pairModal').style.display = 'none'; select(x); frame1(x); setFollow(true); } });
    mid.querySelectorAll('[data-psplit]').forEach(b => b.onclick = () => { const x = fishes.find(o => o.id === +b.dataset.psplit), p = x && fishes.find(o => o.id === x.partnerId);
      for (const y of [x, p]) if (y){ y.partnerId = null; y.breedPlan = null; } log(`💔 แยกคู่ ${x?.name} กับ ${p?.name}`); renderPair(); renderInfo(); save(); });
  };
  if (!m || !f){ mid.innerHTML = `<div class="pair"><img src="${m ? m.thumb : ''}" style="${m ? '' : 'opacity:.2'}"><span style="font-size:30px">💕</span><img src="${f ? f.thumb : ''}" style="${f ? '' : 'opacity:.2'}"></div><p class="muted">เลือกตัวผู้ทางซ้าย และตัวเมียทางขวา (ผสมข้ามชนิดอาหารได้ ลูกกินได้ทั้งสองแบบ)</p>${pairList}`; wire(); return; }
  const cross = m.species.join() !== f.species.join(), ids = [...new Set([...f.species, ...m.species])].sort((a, b) => a - b), R = f.R, probs = [];
  if (!PM.plan || PM.plan.key !== m.id + '-' + f.id){ const old = f.breedPlan?.mate === m.id ? f.breedPlan.parts : null; PM.plan = { key: m.id + '-' + f.id, parts: { ...(old || { 1: 'dad', 2: 'mom', 3: 'dad', 4: 'mom' }) } }; }
  const planUI = cross ? `<div class="plan"><b>🧬 ลูกผสมจะได้ส่วนไหนจากใคร</b> <span class="muted">(กำหนดเองได้ ลูกทุกตัวหน้าตาตามนี้)</span>
    ${PARTS.map(p => `<div class="prow"><span>${PART_TH[p]}</span><button class="sm ${PM.plan.parts[p] === 'dad' ? 'on' : ''}" data-pp="${p}" data-who="dad">♂ ${esc(m.name)}</button><button class="sm ${PM.plan.parts[p] === 'mom' ? 'on' : ''}" data-pp="${p}" data-who="mom">♀ ${esc(f.name)}</button></div>`).join('')}
    <div class="muted">สีของลูกตาม “ตัว” (ลำตัวมาจากใคร สีก็ตามคนนั้น)</div></div>`
    : `<div class="muted" style="margin:6px 0">สายพันธุ์เดียวกัน: ลูกตัวผู้หน้าตาเหมือนพ่อ ลูกตัวเมียหน้าตาเหมือนแม่ (ไม่สุ่ม)</div>`;
  const kd = childDiet(f, m) || [f.role];
  for (const x of [m, f]) if (!x.adult) probs.push(`${x.name} ยังไม่โตเต็มวัย`);
  for (const x of [m, f]) if (x.sterile) probs.push(`🚫 ${x.name} เป็นหมัน (ลูกผสม) มีลูกไม่ได้`);
  const already = f.partnerId === m.id;
  mid.innerHTML = `<div class="pair"><img src="${m.thumb}"><span style="font-size:30px">💕</span><img src="${f.thumb}"></div>
    <div><b>${esc(m.name)}</b> ♂ × <b>${esc(f.name)}</b> ♀ · ${R.ico} ${R.short}</div>
    <div style="margin:6px 0">ลูกจะเป็น: ${spChips(ids)}</div>
    <div style="margin:4px 0">🍽️ ลูกจะกิน: <b>${dietLabel(kd)}</b>${m.role !== f.role ? ' · 📏 ขนาดตัวตามแม่' : ''}</div>
    <div class="muted">${cross ? '🧬 ข้ามสายพันธุ์ → ลูกผสม' : '✓ สายพันธุ์เดียวกัน ลูกพันธุ์แท้'} · ไข่ครั้งละ ${broodRange(f, m).join('-')} ฟอง · ฟักใน ~${Math.round(HATCH[f.role]*24)} ชม.ในเกม</div>
    ${planUI}
    <div class="kids" id="pmKids"><span class="muted">กำลังทำนายหน้าตาลูก...</span></div>
    ${probs.length ? `<p style="color:var(--bad)">⚠️ ${probs.join(' · ')}</p>` : ''}
    <div style="margin-top:10px"><button class="big pink" id="pmGo" ${probs.length || (already && !cross) ? 'disabled' : ''}>${already ? (cross ? '💾 บันทึกแผนลูกใหม่' : '💍 เป็นคู่กันอยู่แล้ว') : '💍 จับคู่'}</button></div>
    <div class="muted" style="margin-top:6px">คู่ที่จับไว้จะว่ายไปด้วยกัน แม่จะวางไข่ในแนวปะการังหรือดงสาหร่ายเมื่ออิ่มและพ้นช่วงพักฟื้น</div>${pairList}`;
  wire();
  setTimeout(() => { const box = $('pmKids'); if (!box) return; box.innerHTML = '';
    for (const g of ['m', 'f']){ let bd = null; try { bd = breedData(f, m, { gender: g, noMutate: true, pick: cross ? PM.plan.parts : Object.fromEntries(PARTS.map(p => [p, g === 'm' ? 'dad' : 'mom'])) }); } catch (e){ console.warn(e); } if (!bd) continue;
      const fig = document.createElement('figure'), img = document.createElement('img'); img.src = hueShift(fdComposite(bd.fd), bd.genes.hue).toDataURL();
      const cap = document.createElement('figcaption'); cap.textContent = `${g === 'm' ? '♂' : '♀'} ` + Object.entries(bd.inherit).map(([p, w]) => PART_TH[p] + ':' + w).join(' ');
      fig.append(img, cap); box.append(fig); } }, 20);
  mid.querySelectorAll('[data-pp]').forEach(b => b.onclick = () => { PM.plan.parts[b.dataset.pp] = b.dataset.who; renderPair(); });
  $('pmGo').onclick = () => {
    for (const x of [m, f]){ const old = x.partnerId != null && fishes.find(o => o.id === x.partnerId); if (old && old !== m && old !== f){ old.partnerId = null; old.breedPlan = null; } }
    if (!already) D.stat('pairs');
    m.partnerId = f.id; f.partnerId = m.id;
    if (cross){ f.breedPlan = { mate: m.id, parts: { ...PM.plan.parts } }; m.breedPlan = { mate: f.id, parts: { ...PM.plan.parts } }; } else m.breedPlan = f.breedPlan = null;
    log(`💍 จับคู่ ${m.name} ♂ กับ ${f.name} ♀`); toast(`💍 จับคู่ <b>${esc(m.name)}</b> กับ <b>${esc(f.name)}</b> แล้ว!`);
    pop('💕', f.pos.clone().add(tmp.set(0, f.cur*.5, 0)), f.cur);
    $('pairModal').style.display = 'none'; select(f); frame1(f); save();
  };
}
for (const id of ['pmM', 'pmF']) $(id).onclick = e => { const el = e.target.closest('.pc'); if (!el) return; const x = fishes.find(f => f.id === +el.dataset.id); if (!x) return; PM[x.gender] = PM[x.gender] === x ? null : x; renderPair(); };
$('pairBtn').onclick = () => openPair(sel);

/* ===================== 🥚 egg viewer ===================== */
let eggFocus = null;
function openEggs(c){ eggFocus = c || null; $('eggModal').style.display = 'flex'; renderEggs(); }
function eggBtnText(){ const n = clutches.length; $('eggBtn').textContent = n ? `🥚 ไข่ปลา (${n})` : '🥚 ไข่ปลา'; }
function renderEggs(){
  const L = [...clutches].sort((a, b) => (b === eggFocus) - (a === eggFocus) || (b.t/b.hatchAt) - (a.t/a.hatchAt));
  $('eggBody').innerHTML = L.length ? L.map(c => { const p = clamp(c.t/c.hatchAt, 0, 1), left = Math.max(0, (c.hatchAt - c.t)*24);
    for (const e of c.eggs) if (!e.thumb) e.thumb = fishThumb(e.fd, e.genes.hue);
    return `<div class="eggc ${c === eggFocus ? 'foc' : ''}"><div class="eh"><img src="${c.momThumb}"><span>×</span><img src="${c.dadThumb}"><div style="flex:1"><b>${(c.diet || [c.role]).map(k => ROLES[k].ico).join('')} ${esc(c.momName)} ♀ × ${esc(c.dadName)} ♂</b>${c.hybrid ? ' 🧪' : ''}
      <div class="muted">🥚 ${c.eggs.length} ฟอง · ใน${c.where} · ${esc(spName(c.species))} · รุ่น ${c.gen}</div></div><button class="sm" data-elook="${c.id}">🎥 ไปดู</button></div>
      <div class="bar" style="margin:6px 0"><i style="width:${p*100}%;background:var(--acc2)"></i></div><div class="muted" style="font-size:11px">${p < 1 ? `จะฟักในอีกประมาณ ${left < 1 ? 'ไม่ถึง 1' : Math.round(left)} ชม.ในเกม` : 'กำลังฟัก...'} · 👶 ลูกในไข่:</div>
      <div class="pprev">${c.eggs.map(e => `<div title="${e.gender === 'm' ? 'ตัวผู้' : 'ตัวเมีย'}"><img src="${e.thumb}" style="${p < .5 ? 'filter:brightness(.25) blur(2px)' : p < .85 ? 'filter:brightness(.6) blur(.6px)' : ''}">${e.mutated && p >= .5 ? '<span>✨</span>' : ''}</div>`).join('')}</div></div>`; }).join('')
    : '<div class="muted" style="padding:14px">ยังไม่มีไข่ในทะเล · แม่ปลาที่โตเต็มวัยและอิ่มจะวางไข่ในแนวปะการังหรือดงสาหร่ายเอง หรือกด 💕 จับคู่ เพื่อเลือกพ่อแม่เอง</div>';
  $('eggBody').querySelectorAll('[data-elook]').forEach(b => b.onclick = () => { const c = clutches.find(x => x.id === +b.dataset.elook); if (!c) return; $('eggModal').style.display = 'none'; select(null);
    const dir = cam.position.clone().sub(ctl.target).normalize(); ctl.target.copy(c.pos); cam.position.copy(c.pos).addScaledVector(dir, 5 + c.momLen); ctl.update(); });
}
$('eggBtn').onclick = () => openEggs();
/* ===================== ▾ collapsible panels (remembered in the save) ===================== */
const COL_PANELS = ['hud', 'chain', 'side', 'info', 'logBox'];
function ensureCol(el){
  if (!el || [...el.children].some(c => c.classList.contains('colBtn'))) return;
  const b = document.createElement('button'); b.className = 'sm colBtn';
  b.onclick = e => { e.stopPropagation(); S.ui ||= {}; S.ui[el.id] = !S.ui[el.id]; applyCollapse(); save(); };
  el.appendChild(b); applyCollapse();
}
function applyCollapse(){
  for (const id of COL_PANELS){ const el = $(id), m = !!S.ui?.[id]; el.classList.toggle('mini', m);
    const b = [...el.children].find(c => c.classList.contains('colBtn')); if (b){ b.textContent = m ? '▸' : '▾'; b.title = m ? 'ขยาย' : 'ย่อ'; } }
}
{ const mo = new MutationObserver(ms => { for (const m of ms) ensureCol(m.target); });
  for (const id of COL_PANELS){ ensureCol($(id)); mo.observe($(id), { childList: true }); } }
/* ===================== 📘 species settings ===================== */
let spSel = null, spHyb = null;   // spHyb: the key ('1,4') of the cross picked in the list
function openSpecies(s, hyb){ spHyb = hyb || null; spSel = hyb ? null : s || (spSel && species.includes(spSel) ? spSel : species[0]) || null; $('spModal').style.display = 'flex'; renderSpecies(); }
// 🧪 crosses: every mix that lives in the sea now, plus any the player has named
function hybList(){ const m = new Map();
  for (const f of fishes) if (f.species.length > 1){ const k = spKey(f.species); if (!m.has(k)) m.set(k, { key: k, ids: f.species.map(Number).sort((a, b) => a - b), fs: [] }); m.get(k).fs.push(f); }
  for (const k of Object.keys(S.hybNames || {})) if (!m.has(k)) m.set(k, { key: k, ids: k.split(',').map(Number), fs: [] });
  return [...m.values()]; }
function renderHybrid(h){
  const box = $('spEdit'), fs = h.fs, ex = fs[0], diets = [...new Set(fs.map(f => dietOf(f).join('/')))].map(d => dietLabel(d.split('/'))), lines = [...new Set(fs.map(momLine))].filter(id => id != null), lineTxt = lines.map(id => { const sp = spById(id), r = spBrood(id, fs.find(f => momLine(f) === id)?.role || 'herb'); return `${esc(sp?.name ?? '?')}: ${r.join('-')} ฟอง · ${sp?.breedTimes ? sp.breedTimes + ' ครั้ง/ตัว' : 'ผสมได้ตามปกติ'}`; }).join('<br>');
  box.innerHTML = `${ex ? `<img src="${ex.thumb}" style="width:100%;max-width:260px;height:110px;object-fit:contain;background:rgba(0,0,0,.3);border-radius:10px">` : ''}
    <div class="kv" style="margin-top:8px"><span>🧪 ชื่อพันธุ์ผสม</span><input type="text" id="hbName" maxlength="30" value="${esc(spName(h.ids))}">
    <span>ผสมจาก</span><span>${spChips(h.ids)}</span>
    <span>ในทะเลตอนนี้</span><span>${fs.length} ตัว (♂${fs.filter(f => f.gender === 'm').length} ♀${fs.filter(f => f.gender === 'f').length})${fs.length ? '' : ' · ไม่เหลือในทะเลแล้ว'}</span>
    ${diets.length ? `<span>🍽️ กิน</span><span>${diets.join('<br>')}</span>` : ''}
    ${lineTxt ? `<span>🥚 วางไข่ตามสายแม่</span><span>${lineTxt}</span>` : ''}
    <span>🚫 โอกาสเป็นหมัน</span><span><input type="number" id="hbST" min="0" max="100" value="${Math.round(sterileP(h.ids)*100)}" style="width:60px"> %${S.hybSterile?.[h.key] != null ? ' <button class="sm" id="hbSTr">↺ ใช้ค่าของพันธุ์พ่อแม่</button>' : ' <span class="muted">(ตามพันธุ์พ่อแม่)</span>'}
      <div class="muted">ใช้กับลูกที่เกิดใหม่ · ตัวที่เกิดแล้วไม่เปลี่ยน · ตอนนี้เป็นหมัน ${fs.filter(f => f.sterile).length}/${fs.length} ตัว</div></span></div>
    ${fs.length ? '<div style="margin-top:8px"><button id="hbSel">☑️ เลือกทั้งพันธุ์ในทะเล</button></div>' : ''}
    <div class="muted" style="margin-top:8px">พันธุ์ผสมวางไข่ตามพันธุ์ฝั่งแม่ (ส่งต่อจากแม่สู่ลูกสาว) · ตั้งจำนวนไข่และจำนวนครั้งได้ที่พันธุ์นั้นทางซ้าย · ตัวเมียพันธุ์ผสมหาคู่เองได้กับตัวผู้พันธุ์ผสมเดียวกันหรือพันธุ์พ่อแม่</div>`;
  $('hbName').onchange = e => { const n = e.target.value.trim(); (S.hybNames = S.hybNames || {})[h.key] = n.slice(0, 30) || h.ids.map(id => spById(id)?.name ?? '?').join(' × '); renderSpecies(); renderList(); if (sel) renderInfo(); save(); };
  $('hbST').onchange = e => { const v = clamp(Math.round(+e.target.value || 0), 0, 100); (S.hybSterile = S.hybSterile || {})[h.key] = v; log(`🧪 ${spName(h.ids)} ลูกเป็นหมัน ${v}%`); renderSpecies(); save(); };
  if ($('hbSTr')) $('hbSTr').onclick = () => { delete S.hybSterile[h.key]; renderSpecies(); save(); };
  if ($('hbSel')) $('hbSel').onclick = () => { $('spModal').style.display = 'none'; setMulti(fishes.filter(o => spKey(o.species) === h.key)); };
}
function renderSpecies(){
  const hy = hybList(); if (spHyb && !hy.some(h => h.key === spHyb)) spHyb = null; if (!spHyb && !spSel) spSel = species[0] || null;
  $('spList').innerHTML = (species.map(s => { const fs = fishes.filter(f => f.species.includes(s.id)), roles = [...new Set(fs.map(f => f.R.ico))].join('');
    return `<div class="si ${spSel === s ? 'sel' : ''}" data-sid="${s.id}"><span class="dot" style="background:${s.color}"></span><span style="flex:1">${esc(s.name)} ${roles}</span><span class="muted">${fs.length} ตัว</span></div>`; }).join('') || '<div class="muted">ยังไม่มีสายพันธุ์</div>')
    + (hy.length ? `<div class="muted" style="margin:10px 4px 4px">🧪 พันธุ์ผสม (${hy.length})</div>` + hy.map(h => `<div class="si ${spHyb === h.key ? 'sel' : ''}" data-hyb="${h.key}"><span class="dot" style="background:linear-gradient(90deg,${h.ids.map(id => spById(id)?.color || '#888').join(',')})"></span><span style="flex:1">${esc(spName(h.ids))} ${[...new Set(h.fs.map(dietIco))].join(' ')}</span><span class="muted">${h.fs.length} ตัว</span></div>`).join('') : '');
  $('spList').querySelectorAll('[data-sid]').forEach(el => el.onclick = () => { spSel = spById(+el.dataset.sid); spHyb = null; renderSpecies(); });
  $('spList').querySelectorAll('[data-hyb]').forEach(el => el.onclick = () => { spHyb = el.dataset.hyb; spSel = null; renderSpecies(); });
  if (spHyb) return renderHybrid(hy.find(h => h.key === spHyb));
  const s = spSel, box = $('spEdit'); if (!s){ box.innerHTML = '<div class="muted">เลือกสายพันธุ์ทางซ้าย</div>'; return; }
  const fs = fishes.filter(f => f.species.includes(s.id)), role = fs[0]?.role || 'herb', R = ROLES[role], cur = spBrood(s.id, role), custom = !!s.broodMin, BMX = 100;   // up to 100 eggs per brood
  const ex = fs.find(f => f.species.length === 1) || fs[0];
  box.innerHTML = `${ex ? `<img src="${ex.thumb}" style="width:100%;max-width:260px;height:110px;object-fit:contain;background:rgba(0,0,0,.3);border-radius:10px">` : ''}
    <div class="kv" style="margin-top:8px"><span>ชื่อสายพันธุ์</span><input type="text" id="spName" maxlength="24" value="${esc(s.name)}">
    <span>สีประจำพันธุ์</span><input type="color" id="spColor" value="${s.color}">
    <span>ในทะเลตอนนี้</span><span>${fs.length} ตัว (♂${fs.filter(f => f.gender === 'm').length} ♀${fs.filter(f => f.gender === 'f').length}) · ${R.ico} ${R.short}</span>
    <span>🥚 วางไข่ครั้งละ</span><span><input type="number" id="spB0" min="1" max="${BMX}" value="${cur[0]}" style="width:60px"> ถึง <input type="number" id="spB1" min="1" max="${BMX}" value="${cur[1]}" style="width:60px"> ฟอง
      <div class="muted">${custom ? '✏️ ตั้งเอง' : `ค่าเริ่มต้นของ${R.short}`} · ค่าเริ่มต้น: 🌿 ${ROLES.herb.brood.join('-')} · 🐟 ${ROLES.small.brood.join('-')} · 🦈 ${ROLES.big.brood.join('-')}</div>
      ${custom ? '<button class="sm" id="spBReset">↺ กลับเป็นค่าเริ่มต้น</button>' : ''}</span>
    <span>💞 ผสมพันธุ์ตลอดชีวิต</span><span><input type="number" id="spBT" min="0" max="50" value="${s.breedTimes || 0}" style="width:60px"> ครั้ง/ตัว
      <div class="muted">${s.breedTimes ? `ห่างกันประมาณ ${Math.max(.15, (R.life - R.adult)*.9/s.breedTimes).toFixed(1)} วัน · ครบแล้วจะไม่ผสมพันธุ์อีก` : `0 = ตามปกติ (ทุก ${R.cool} วัน ไม่จำกัดครั้ง)`}</div></span>
    <span>🚫 ลูกผสมเป็นหมัน</span><span><input type="number" id="spHS" min="0" max="100" value="${s.hybSterile ?? 50}" style="width:60px"> %
      <div class="muted">โอกาสที่ลูกผสมซึ่งมีเลือดพันธุ์นี้เกิดมาเป็นหมัน (ค่าเริ่มต้น 50%) · พ่อแม่ตั้งไม่เท่ากันใช้ค่าเฉลี่ย · ตั้งเฉพาะคู่ได้ที่พันธุ์ผสม</div></span></div>
    <div class="muted" style="margin-top:8px">ลูกผสมข้ามสายพันธุ์วางไข่ตามพันธุ์ฝั่งแม่ · ยิ่งวางไข่มาก ประชากรยิ่งโตเร็ว อาจทำให้ทะเลเสียสมดุล · ทะเลมีปลาได้สูงสุด ${MAX} ตัว ถ้าเต็ม ไข่จะฝ่อ</div>`;
  $('spName').onchange = e => { s.name = e.target.value.trim() || s.name; renderSpecies(); renderList(); save(); };
  $('spColor').onchange = e => { s.color = e.target.value; renderSpecies(); save(); };
  const setB = () => { let a = clamp(Math.round(+$('spB0').value || 1), 1, BMX), b = clamp(Math.round(+$('spB1').value || a), 1, BMX); if (b < a) b = a;
    s.broodMin = a; s.broodMax = b; log(`📘 ${s.name} วางไข่ครั้งละ ${a}-${b} ฟอง`); renderSpecies(); save(); };
  $('spB0').onchange = setB; $('spB1').onchange = setB;
  $('spBT').onchange = e => { const v = clamp(Math.round(+e.target.value || 0), 0, 50); if (v) s.breedTimes = v; else delete s.breedTimes;
    log(`📘 ${s.name} ผสมพันธุ์ได้${v ? ` ${v} ครั้งตลอดชีวิต` : 'ตามปกติ'}`); renderSpecies(); if (sel) liveInfo(); save(); };
  $('spHS').onchange = e => { const v = clamp(Math.round(+e.target.value || 0), 0, 100); if (v === 50) delete s.hybSterile; else s.hybSterile = v; log(`📘 ลูกผสมที่มีเลือด ${s.name} เป็นหมัน ${v}%`); renderSpecies(); save(); };
  if ($('spBReset')) $('spBReset').onclick = () => { delete s.broodMin; delete s.broodMax; renderSpecies(); save(); };
}
$('speciesBtn').onclick = () => openSpecies();
/* ===================== 🧬 bring back an extinct species ===================== */
const extinctSpecies = () => { refreshModels(); return species.filter(s => s.model?.urls && !fishes.some(f => f.species.includes(s.id))); };
function openRevive(){
  let m = $('rvModal');
  if (!m){ m = document.createElement('div'); m.id = 'rvModal'; m.className = 'modal'; document.body.appendChild(m); m.addEventListener('pointerdown', e => { if (e.target === m) m.style.display = 'none'; }); }
  const ext = extinctSpecies();
  m.innerHTML = `<div class="card" style="width:min(580px,95vw);max-height:86vh;overflow:auto">
    <h2><span>🧬 กู้คืนปลาสูญพันธุ์</span><button class="sm" id="rvX">✕</button></h2>
    <div class="muted">สายพันธุ์ที่ไม่เหลือในทะเลแล้ว · ปล่อยกลับลงทะเลด้วยหน้าตาของตัวสุดท้ายที่เคยมี (ตัวผู้-ตัวเมียสลับกัน โตพร้อมผสมพันธุ์)</div>
    ${ext.length ? ext.map(s => { const R = ROLES[s.model.role] || ROLES.herb; return `<div style="display:flex;gap:10px;align-items:center;margin-top:10px;padding:8px 10px;border-radius:12px;background:rgba(255,255,255,.06)">
      ${s.model.thumb ? `<img src="${s.model.thumb}" style="width:96px;height:54px;object-fit:contain;background:rgba(0,0,0,.3);border-radius:8px">` : ''}
      <div style="flex:1;min-width:0"><b><span class="dot" style="background:${s.color};display:inline-block;width:10px;height:10px;border-radius:50%"></span> ${esc(s.name)}</b><div class="muted">${R.ico} ${R.short} · ยาว ${fmtLen(s.model.len)}</div></div>
      <select data-rvn="${s.id}">${[2, 4, 6, 10].map(n => `<option value="${n}">${n} ตัว</option>`).join('')}</select>
      <button class="warm" data-rv="${s.id}">🧬 กู้คืน</button></div>`; }).join('') : '<div style="margin-top:16px;text-align:center">ยังไม่มีสายพันธุ์ไหนสูญพันธุ์ 🎉</div>'}</div>`;
  m.style.display = 'flex';
  $('rvX').onclick = () => { m.style.display = 'none'; };
  m.querySelectorAll('[data-rv]').forEach(b => b.onclick = async () => { b.disabled = true; const s = spById(+b.dataset.rv), n = +m.querySelector(`[data-rvn="${s.id}"]`).value; m.style.display = 'none'; await reviveSpecies(s, n); });
}
async function reviveSpecies(s, n){
  const md = s?.model; if (!md?.urls) return;
  const room = MAX - fishes.length; if (room < 1) return toast(`ทะเลเต็มแล้ว (${MAX} ตัว)`); n = Math.min(n, room);
  let fd; try { fd = await fdFromURLs(...md.urls); } catch (e){ console.warn(e); return toast('⚠️ โหลดหน้าตาปลาสายพันธุ์นี้ไม่ได้'); }
  const role = ROLES[md.role] ? md.role : 'herb', R = ROLES[role]; let first = null;
  for (let i = 0; i < n; i++){
    const f = addFish({ gender: i % 2 ? 'f' : 'm', species: [s.id], role, genes: { hue: md.hue || 0, size: 1, speed: +rand(.9, 1.1).toFixed(2) }, len: +(md.len*rand(.92, 1.08)).toFixed(2),
      age: R.adult + rand(0, .5), energy: 85, lastBred: S.day - R.cool, pos: new THREE.Vector3(ctl.target.x + rand(-3, 3), ctl.target.y + rand(-1, 1), ctl.target.z + rand(-3, 3)) }, fd);
    if (f){ f._urls = [...md.urls]; if (!first) first = f; }
  }
  if (!first) return;
  log(`🧬 กู้คืนสายพันธุ์ ${s.name} กลับมา ${n} ตัว`); toast(`🧬 <b>${esc(s.name)}</b> กลับมาว่ายในทะเลแล้ว ×${n}`);
  select(first); frame1(first); renderList(); balance(); renderChain(); save();
}
$('reviveBtn').onclick = () => openRevive();
/* ===================== 🐠 tunnel aquarium (VR on phones) ===================== */
// every species remembers what one of its fish looked like, so an extinct species can still be shown as a replica
function refreshModels(){
  for (const s of species){ const f = fishes.find(o => o.species.length === 1 && o.species[0] === s.id) || fishes.find(o => o.species.includes(s.id));
    if (f && s.model?.fid !== f.id) s.model = { fid: f.id, urls: f.urls(), hue: f.genes.hue, len: f.len, role: f.role, thumb: f.thumb }; }
}
const dkMap = new WeakMap();
function dkey(urls){ let k = dkMap.get(urls); if (k) return k; let h1 = 0x811c9dc5, h2 = 0x9e3779b9; const str = urls.map(u => u || '').join('|');
  for (let i = 0; i < str.length; i++){ const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
  k = (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + str.length.toString(36); dkMap.set(urls, k); return k; }
function aqSnapshot(cloud){
  refreshModels();
  const designs = cloud ? {} : [], idx = new Map();
  const des = (key, make) => { if (!idx.has(key)){ const id = cloud ? key : designs.length; idx.set(key, id); designs[id] = make(); } return idx.get(key); };
  const fish = fishes.map(f => ({ id: f.id, name: f.name, gender: f.gender, role: f.role, species: [...f.species], len: +f.cur.toFixed(3), hue: f.genes.hue, gen: f.gen,
    d: cloud ? des(dkey(f.urls()), () => ({ urls: f.urls() })) : des(f.fd, () => ({ fd: f.fd })) }));
  const arch = [...archive.values()].reverse();
  const sp = species.map(s => { const fs = fishes.filter(f => f.species.includes(s.id)), ar = !fs.length ? arch.find(a => a.species?.includes(s.id)) : null;
    const role = fs.find(f => f.species.length === 1)?.role || fs[0]?.role || s.model?.role || ar?.role || 'herb', m = s.model;
    const o = { id: s.id, name: s.name, color: s.color, role, brood: spBrood(s.id, role), status: fs.length ? 'alive' : m || ar ? 'extinct' : 'none',
      thumb: (fs.find(f => f.species.length === 1) || fs[0])?.thumb || m?.thumb || ar?.thumb || null, model: null };
    if (o.status === 'extinct' && m) o.model = cloud ? { d: des(dkey(m.urls), () => ({ urls: m.urls })), hue: m.hue, len: m.len, role: m.role } : { urls: m.urls, hue: m.hue, len: m.len, role: m.role };
    return o; });
  return { day: S.day, species: sp, fish, designs };
}
const aq = initAquarium({ R, snapshot: aqSnapshot, simTick, fdFromURLs: u => fdFromURLs(...u), toast,
  onEnter(){ ctl.enabled = false; setTool(null); if (multiMode) setMultiMode(false); document.querySelectorAll('.modal').forEach(m => m.style.display = 'none'); D.stat('aquarium'); },
  onExit(){ ctl.enabled = true; R.setPixelRatio(Math.min(devicePixelRatio, Q.pr)); cam.aspect = innerWidth/innerHeight; cam.updateProjectionMatrix(); R.setSize(innerWidth, innerHeight); } });
$('aqBtn').onclick = () => aq.enter();
// 📷 AR: fish swim around you over the rear camera (the sea itself pauses meanwhile)
const ar = initAR({ snapshot: aqSnapshot, fdFromURLs: u => fdFromURLs(...u), toast, cloud: aq.cloud,
  onEnter(){ ctl.enabled = false; setTool(null); if (multiMode) setMultiMode(false); document.querySelectorAll('.modal').forEach(m => m.style.display = 'none'); },
  onExit(){ ctl.enabled = true; last = performance.now(); } });
$('arBtn').onclick = () => { if (aq.active) return; ar.press(); };   // computer: connect the phone first · phone: straight in
/* ===================== save / load (older tank & ocean saves move into the sea) ===================== */
let saving = false, ready = false, again = false;
const brokenRecs = [];   // fish records that could not be loaded this time: kept in the save untouched, never silently deleted
async function save(){
  if (noSave || !ready) return; refreshModels(); if (saving){ again = true; return; } saving = true;
  try { await kvSet('sea', { v: 3, real: Date.now(), S: { ...S, log: S.log.slice(0, 50) }, species, archive: [...archive.values()], corals: corals.map(c => [+c.x.toFixed(1), +c.z.toFixed(1)]), clutches: clutches.map(c => ({ ...c, mesh: undefined, pos: c.pos.toArray(), eggs: c.eggs.map(e => ({ gender: e.gender, inherit: e.inherit, genes: e.genes, mutated: e.mutated, len: e.len, urls: e._urls || (e._urls = fdURLs(e.fd)) })) })), patches: patches.map(p => ({ id: p.id, x: p.x, z: p.z, b: +p.b.toFixed(3) })),
    fish: [...fishes.map(f => f.toJSON()), ...brokenRecs], extras: extras.toJSON() }); } catch (err){ console.warn(err); }
  saving = false; if (again){ again = false; save(); }
}
async function loadFishRecs(recs, map = r => r, keepBroken = false){
  let i = 0; const cache = new Map();
  for (const r0 of recs){ i++; $('ocLoad').textContent = `กำลังเตรียมทะเล ${i}/${recs.length}...`; $('ocLoad').style.display = 'block';
    if (fishes.length >= MAX) break;
    try { const r = map(r0), key = r.imgURL + '|' + r.lblURL + '|' + r.finURL + '|' + r.rootURL + '|' + r.prof;
      if (!cache.has(key)) cache.set(key, fdFromURLs(r.imgURL, r.lblURL, r.finURL, r.rootURL, r.prof));
      const f = addFish(r, await cache.get(key)); if (f) f._urls = [r.imgURL, r.lblURL, r.finURL || null, r.rootURL || null, r.prof || null]; } catch (e){ console.warn("fish not loaded, kept in save", e); if (keepBroken && r0?.imgURL) brokenRecs.push(r0); }
    if (i % 4 === 0) await new Promise(res => setTimeout(res, 0)); }
  $('ocLoad').style.display = 'none';
}
async function load(){
  let data = null; try { data = await kvGet('sea'); } catch (e){ console.warn(e); }
  if (data){
    Object.assign(S, data.S); species.push(...(data.species || [])); for (const a of data.archive || []) archive.set(a.id, a);
    for (const p of data.patches || []) addPatch(p.x, p.z, p.b, p.id);
    for (const [x, z] of data.corals || []) addCoral(x, z);
    await loadFishRecs(data.fish || [], undefined, true);
    for (const c of data.clutches || []){ try { const eggs = [];
      for (const e of c.eggs){ const fd = await fdFromURLs(...e.urls); eggs.push({ fd, gender: e.gender, inherit: e.inherit, genes: e.genes, mutated: e.mutated, len: e.len, _urls: e.urls }); }
      const k = { ...c, eggs, pos: new THREE.Vector3(...c.pos) }; nextClutch = Math.max(nextClutch, k.id + 1); clutchMesh(k); clutches.push(k); } catch (err){ console.warn(err); } }
    extras.load(data.extras);
  } else {
    let old = null; try { old = await kvGet('save'); } catch {}
    if (old && (old.fish?.length || old.ocean?.recs?.length)){
      // 🐠 an older game: every tank fish and every ocean fish swims into the new sea
      Object.assign(S, { nextSp: old.S?.nextSp || 1, nextId: old.S?.nextId || 1, log: old.S?.log || [] }); species.push(...(old.species || []).map(s => ({ id: s.id, name: s.name, color: s.color })));
      for (const [x, z] of [[-30, 20], [25, 28], [32, -24], [-24, -30], [0, 4], [-44, -4], [44, 6], [6, 40], [-10, -46]]) addPatch(x, z, rand(.7, 1));
      const tank = (old.fish || []).map(r => ({ ...r, role: 'herb', len: clamp(.25*(r.genes?.size || 1), .1, 1.2), age: 2, energy: 80, pos: null }));
      const roleOfLen = l => l < 1.2 ? 'herb' : l < 2.5 ? 'small' : 'big';
      const sea = (old.ocean?.recs || []).filter(r => r.kind === 'fish').map(r => ({ ...r, id: undefined, role: roleOfLen(r.len), age: 3, energy: 80, pos: null }));
      await loadFishRecs([...tank.map(r => ({ ...r, id: undefined })), ...sea]);
      extras.load(old.extras);
      const lost = (old.ocean?.recs || []).filter(r => r.kind === 'creature').length;
      log(`🌊 ย้ายปลาจากตู้และมหาสมุทรเดิมมาอยู่ในทะเลแล้ว ${fishes.length} ตัว`);
      toast(`🌊 ตู้ปลาเปลี่ยนเป็นทะเลแล้ว! ย้ายปลามา ${fishes.length} ตัว · ปลาจากตู้เริ่มเป็นปลากินพืช เปลี่ยนอาหารได้ในหน้าข้อมูลปลา${lost ? ` · สัตว์ในจินตนาการ ${lost} ตัวไม่ได้ย้ายมา` : ''}`, null, 14000);
      $('help').style.display = 'flex';
    } else { starter(); let keep = null; try { keep = await kvGet('seaKeepExtras'); if (keep) await kvDel('seaKeepExtras'); } catch {} extras.load(keep); $('help').style.display = 'flex'; }
  }
  applyCollapse();
  $('creative').checked = !!S.creative; setLabels(S.labels !== false); setSpeed(S.speed ?? 1);
  extras.tick(); balance(); renderChain(); renderList();
  ready = true; if (!data) await save();
}
setInterval(save, 25000);
$('resetBtn').onclick = async () => { if (!await uiConfirm('🗑️ เริ่มทะเลใหม่?\nปลาทั้งหมดจะหายไป (ความสำเร็จ ⭐ ยังอยู่)')) return; noSave = true; const ex = extras.toJSON(); await kvSet('sea', null).catch(() => {}); try { await kvDel('sea'); await kvDel('save'); } catch {} await kvSet('seaKeepExtras', ex).catch(() => {}); location.reload(); };
addEventListener('visibilitychange', () => { if (document.hidden) save(); });

/* ===================== 🎮 ร่วมเล่น: play as one fish — swim, dash, eat, sleep, mate, raise the young ===================== */
const fmtWait = d => d >= 1 ? `${d.toFixed(1)} วัน` : `${Math.max(1, Math.round(d*24))} ชม.ในเกม`;
function playHint(t, ms = 3500){ P.hint = t; P.hintT = Tm + ms/1000; }
// movement from keys / the on-screen stick, relative to where the camera looks; returns the speed for updateFish
function playSteer(f, dt, cruise, L){
  let mx = P.joy.x, mz = -P.joy.y, my = P.up;
  if (keys.has('w') || keys.has('arrowup')) mz += 1; if (keys.has('s') || keys.has('arrowdown')) mz -= 1;
  if (keys.has('d') || keys.has('arrowright')) mx += 1; if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
  if (keys.has('e') || keys.has(' ')) my += 1; if (keys.has('q') || keys.has('c')) my -= 1;
  const fw = new THREE.Vector3(); cam.getWorldDirection(fw); const hz = fw.clone().setY(0).normalize(), rt = new THREE.Vector3().crossVectors(hz, new THREE.Vector3(0, 1, 0));
  const dir = new THREE.Vector3().addScaledVector(fw.setY(fw.y*.7), clamp(mz, -1, 1)).addScaledVector(rt, clamp(mx, -1, 1)); dir.y += clamp(my, -1, 1)*.9;
  const want = dir.lengthSq() > .02;
  if (want && P.sleep) playSleep(false);
  if (want && P.auto) stopAuto();   // steering yourself takes over from the auto chase
  P.sprint = want && !P.sleep && (P.run || keys.has('shift')) && P.stam > 0;
  if (P.auto && !P.sleep){ const sp = autoSteer(f, dt, cruise, L);
    if (sp >= 0){ P.stam = clamp(P.stam + (P.sprint ? -22 : 9)*dt, 0, 100); f.state = P.sprint ? (P.tgt?.fish ? 'hunt' : 'dash') : 'swim'; return sp; } }
  P.stam = clamp(P.stam + (P.sprint ? -22 : P.sleep ? 30 : 9)*dt, 0, 100);
  if (P.stam <= 0 && (P.run || keys.has('shift'))) playHint('😮‍💨 เหนื่อยแล้ว ว่ายช้า ๆ หรือนอนพักเพื่อฟื้นแรง 💪');
  const hunter = dietOf(f).some(k => PREY[k]);
  f.state = P.sleep ? 'sleep' : P.sprint ? (hunter ? 'hunt' : 'dash') : want ? 'swim' : 'idle';   // dashing hunters scare their prey
  if (P.sleep){ f.target.set(f.pos.x, seabed(f.pos.x, f.pos.z), f.pos.z); P.zzT -= dt; if (P.zzT <= 0){ P.zzT = 2.5; pop('💤', f.pos.clone().add(tmp2.set(0, L*.4 + .3, 0)), L*.5); } return cruise*.3; }
  if (!want){ f.target.copy(f.pos); return 0; }
  f.target.copy(f.pos).addScaledVector(dir.normalize(), 10 + L*2);
  return cruise*(P.sprint ? 2.6 : 1.5);
}
function playAs(f){
  if (!f || !fishes.includes(f) || aq.active) return;
  if (P.f && P.f !== f) playEnd(true);
  P.f = f; P.stam = 100; P.sleep = false; P.tgt = null; P.auto = false; P.run = false; P.up = 0; P.joy.x = P.joy.y = 0; P.callT = 0; P.mis = {}; P.start = P.lastDay = S.day; P.young = new Set(); P.grown = new Set(); P.nightT = 0;
  f.prey = f.food = null; f.state = 'idle'; f.hide = null;
  select(null); setTool(null); endWatch(); if (!S.speed) setSpeed(1);
  const d = Math.max(f.cur*3, 3) + 3, dir = cam.position.clone().sub(ctl.target).setY(0).normalize();
  ctl.target.copy(f.pos); cam.position.copy(f.pos).addScaledVector(dir.lengthSq() ? dir : tmp.set(0, 0, 1), d).add(tmp.set(0, d*.35, 0)); ctl.update();
  document.body.classList.add('playing'); P.hudT = 0;
  log(`🎮 คุณสวมบทบาทเป็น ${f.R.ico} ${f.name}`);
  toast(`🎮 ตอนนี้คุณคือ <b>${esc(f.name)}</b> ${f.R.ico}<br>${matchMedia('(pointer: coarse)').matches ? 'ลากปุ่มกลมซ้ายล่างเพื่อว่าย · ลากจอเพื่อหมุนกล้อง · แตะเหยื่อแล้วกด 🍽️ = พุ่งไปกินเอง' : 'W A S D ว่าย · E/Q ขึ้น/ลง · Shift วิ่ง · คลิกเหยื่อแล้วกด F = พุ่งไปกินเอง · Z นอน · X ผสมพันธุ์ · G เลี้ยงลูก · ลากเมาส์หมุนกล้อง'}`, null, 9000);
  playHud(1);
}
function playEnd(quiet){
  const f = P.f; if (!f) return; if (f.prey) f.prey = null; P.f = null; P.tgt = null; P.sleep = P.sprint = P.run = P.auto = false; P.up = 0; P.joy.x = P.joy.y = 0;
  if (fishes.includes(f)){ f.state = 'wander'; f.wT = 0; f.target.copy(f.pos); }
  document.body.classList.remove('playing'); $('joyKnob').style.transform = '';
  if (!quiet){ select(fishes.includes(f) ? f : null); toast(`🎮 ออกจากบทบาท ${esc(f.name)} แล้ว`, null, 3000); }
}
function playDied(f, why){
  const kids = fishes.filter(o => o !== f && myKid(o, f));
  playEnd(true);
  const msg = why === 'eaten' ? `😵 <b>${esc(f.name)}</b> ถูกกินแล้ว` : why === 'caught' ? `🎣 <b>${esc(f.name)}</b> ถูกจับขึ้นจากทะเล` : `🕊️ <b>${esc(f.name)}</b> จากไปแล้ว`;
  const heir = kids.sort((a, b) => b.age - a.age)[0];
  toast(`${msg} · จบบทบาท${heir ? `<br>ยังมีลูกอยู่ ${kids.length} ตัว` : ''}`, heir ? { label: `🎮 เล่นต่อเป็น ${heir.name}`, fn: () => playAs(heir) } : null, 12000);
}
function playSleep(v){
  const f = P.f; if (!f) return; P.sleep = v ?? !P.sleep; P.zzT = 0;
  if (P.sleep){ playHint('😴 หลับอยู่ · แรง 💪 ฟื้นเร็ว ใช้พลังงานน้อยลง แต่ระวังนักล่า! ขยับเพื่อตื่น', 5000); }
  else { pop('☀️', f.pos.clone().add(tmp.set(0, f.cur*.4 + .3, 0)), f.cur*.5); playHint('☀️ ตื่นแล้ว'); }
}
// 🍽️ eating: tap a target (or let the game pick the nearest food), press F / 🍽️, and the fish swims there and bites by itself
const PV = new THREE.Vector3();
const preyKinds = f => dietOf(f).map(k => PREY[k]).filter(Boolean);
const edibleFish = (f, o) => o !== f && !o.gone && preyKinds(f).includes(o.role) && !myKid(o, f) && o.cur <= f.cur*1.3;
const edibleItem = (f, it) => items.includes(it) && (it.type === 'carrion' || eats(f, 'herb'));
const tgtName = t => t.clutch ? `🥚 ไข่ของ ${t.clutch.momName}` : t.fish ? `${t.fish.R.ico} ${t.fish.name}` : t.item ? (t.item.type === 'carrion' ? '🍖 ซากปลา' : '🍤 เม็ดอาหาร') : '🌿 ดงสาหร่าย';
function tgtValid(f, t){ return !!t && (t.clutch ? clutches.includes(t.clutch) && t.clutch.eggs.length > 0 && preyKinds(f).length > 0 : t.fish ? edibleFish(f, t.fish) && !t.fish.hidden : t.item ? edibleItem(f, t.item) : t.patch ? patches.includes(t.patch) && t.patch.b > .05 && eats(f, 'herb') : false); }
function tgtPos(f, t){ return t.clutch ? PV.copy(t.clutch.pos).setY(t.clutch.pos.y + .4 + f.cur*.3) : t.fish ? t.fish.pos : t.item ? t.item.pos : PV.set(t.patch.x, seabed(t.patch.x, t.patch.z) + 1.2 + f.cur*.3, t.patch.z); }
function tgtReach(f, t){ return t.clutch ? f.cur*.6 + 1.5 : t.fish ? f.cur*.6 + 1.2 + t.fish.cur*.35 : t.item ? f.cur*.6 + 1.4 : 2.5 + f.cur; }
// one bite at a target in reach; returns true when that target is finished (eaten, or full)
function biteTgt(f, t){
  const L = f.cur;
  if (t.clutch){ if (f.cd > 0) return false; f.cd = 1; misAdd('mEat'); return eatEgg(f, t.clutch, true); }
  if (t.fish){ const o = t.fish; if (f.cd > 0) return false;
    if (Math.random() < .6){ const gain = 35 + 45*Math.min(1, o.cur/L*1.5); f.energy = Math.min(100, f.energy + gain); f.kills++; D.stat('hunts'); f.cd = 1.5; misAdd('mEat');
      addItem('carrion', o.pos.clone(), 12, clamp(o.cur*.35, .25, 2)); pop('😋', o.pos.clone().add(tmp.set(0, L*.3, 0)), L*.5);
      playHint(`😋 จับ ${o.name} ได้! พลังงาน +${Math.round(gain)}`); log(`🎮 ${f.name} (คุณ) ล่า ${o.R.ico} ${o.name} ได้`); die(o, 'eaten'); return true; }
    f.cd = 1.2; o.vel.addScaledVector(tmp.copy(o.pos).sub(f.pos).normalize(), o.cur*2 + 2); pop('💨', o.pos.clone(), o.cur*.4); playHint(`💨 พลาด! ${o.name} หลบได้${P.auto ? ' · กำลังไล่ต่อ…' : ''}`, 1800); return false; }
  if (t.item){ const it = t.item; f.energy = Math.min(100, f.energy + it.v); misAdd('mEat'); pop('😋', it.pos.clone(), .8); removeItem(it); playHint(`😋 อร่อย! พลังงาน +${Math.round(it.v)}`); return true; }
  if (f.cd > 0) return false; f.cd = .9;
  const pt = t.patch, gain = 14 + 16*Math.min(1, L); pt.b = Math.max(0, pt.b - (.015 + .03*L)); f.energy = Math.min(100, f.energy + gain); misAdd('mEat');
  pop('🌿', f.pos.clone().add(tmp.set(0, L*.3, 0)), L*.5); playHint(`🌿 งับสาหร่าย พลังงาน +${Math.round(gain)}`, 1500);
  return f.energy >= 97 || pt.b <= .05;
}
function nearestFood(f, maxD){
  let best = null, bd = maxD;
  for (const o of fishes) if (edibleFish(f, o) && !o.hidden){ const d = o.pos.distanceTo(f.pos); if (d < bd){ bd = d; best = { fish: o }; } }
  for (const it of items) if (edibleItem(f, it)){ const d = it.pos.distanceTo(f.pos)*.8; if (d < bd){ bd = d; best = { item: it }; } }   // food that cannot run away comes first
  if (eats(f, 'herb')) for (const p of patches) if (p.b > .1){ const d = Math.hypot(p.x - f.pos.x, p.z - f.pos.z)*.9; if (d < bd){ bd = d; best = { patch: p }; } }
  return best;
}
function stopAuto(msg){ if (P.f && P.f.prey) P.f.prey = null; P.auto = false; if (msg) playHint(msg); }
function playEat(){
  const f = P.f; if (!f) return; if (P.sleep) playSleep(false);
  if (P.auto) return stopAuto('✋ หยุดไล่แล้ว');
  if (f.energy >= 99) return playHint('😌 อิ่มแล้ว');
  if (P.tgt && !tgtValid(f, P.tgt)) P.tgt = null;
  const t = P.tgt || nearestFood(f, 45);
  if (!t) return playHint(preyKinds(f).length ? `🎯 ไม่เห็นเหยื่อแถวนี้ · เหยื่อของคุณคือ ${preyKinds(f).map(k => ROLES[k].ico).join('')} ที่ตัวเล็กกว่า ลองว่ายไปที่อื่น` : '🌿 ไม่มีอาหารแถวนี้ · ลองว่ายไปหาดงสาหร่าย');
  P.tgt = t; P.auto = true; P.chaseT = 0;
  if (tgtPos(f, t).distanceTo(f.pos) > tgtReach(f, t)) playHint(`${t.fish ? '🏃 พุ่งไปล่า' : '🏊 ว่ายไปกิน'} ${tgtName(t)} · กด 🍽️ / F อีกครั้งหรือขยับเองเพื่อหยุด`, 4000);
}
// called by playSteer while auto-chasing: returns the speed, or -1 to stop
function autoSteer(f, dt, cruise, L){
  const t = P.tgt;
  if (!tgtValid(f, t)){ const why = t?.fish && fishes.includes(t.fish) && t.fish.hidden ? `😤 ${t.fish.name} ซ่อนตัวในปะการังแล้ว` : t?.fish ? `🤷 ${t.fish.name} ไม่อยู่แล้ว` : '🤷 อาหารหมดแล้ว'; P.tgt = null; stopAuto(why); return -1; }
  P.chaseT += dt; if (t.fish && P.chaseT > 25){ P.tgt = null; stopAuto(`🥵 ไล่ ${t.fish.name} ไม่ทัน ลองตัวอื่นนะ`); return -1; }
  const pos = tgtPos(f, t), d = pos.distanceTo(f.pos);
  if (t.fish) f.prey = t.fish;   // the prey notices and runs
  if (d <= tgtReach(f, t)){
    if (biteTgt(f, t)){ P.tgt = null; P.auto = false; f.prey = null; return 0; }
    f.target.copy(pos); return cruise*.8; }
  f.target.copy(pos);
  P.sprint = !!t.fish && P.stam > 3; return cruise*(P.sprint ? 2.6 : 1.5);
}
// tapping in play mode: a fish to hunt, food or algae to eat, a mate to look at
function playTap(){
  const f = P.f, hits = ray.intersectObjects(fishes.flatMap(o => o.f.ms), false);
  for (const h of hits){ const o = h.object.userData.fish; if (!o || o === f) continue;
    if (h.uv){ const px = clamp(Math.round(h.uv.x*511), 0, 511), py = clamp(Math.round((1 - h.uv.y)*255), 0, 255), q = py*512 + px; if (Math.max(o.fd.imgData.data[q*4+3], o.fd.finData ? o.fd.finData.data[q*4+3] : 0) < 40) continue; }
    if (edibleFish(f, o)){ P.tgt = { fish: o }; P.auto = false; pop('🎯', o.pos.clone().add(tmp.set(0, o.cur*.5 + .4, 0)), 1); return playHint(`🎯 เล็ง ${o.name} แล้ว · กด 🍽️ / F เพื่อพุ่งไปล่า`, 5000); }
    if (myKid(o)) return playHint(`👶 ${o.name} ลูกของคุณ`);
    if (mateOk(f, o)) return playHint(`💗 ${o.name} ${o.gender === 'f' ? '♀' : '♂'} คู่ที่ผสมพันธุ์ได้ · ว่ายไปใกล้ ๆ แล้วกด 💕`, 4000);
    if (dietOf(o).some(k => PREY[k] === f.role) && o.cur > f.cur*.77) return playHint(`⚠️ ${o.R.ico} ${o.name} เป็นนักล่าที่กินคุณได้ ระวัง!`, 4000);
    return playHint(preyKinds(f).includes(o.role) ? `😬 ${o.name} ตัวใหญ่เกินจะกิน` : `🙅 ${o.name} ไม่ใช่อาหารของคุณ`, 3000);
  }
  const eh = ray.intersectObjects(clutches.map(c => c.mesh), true)[0];
  if (eh){ const c = eh.object.userData.clutch;
    if (c.momId === f.id || c.dadId === f.id) return playHint(`🥚 ไข่ของคุณ ${c.eggs.length} ฟอง · ฟักใน ~${fmtWait(c.hatchAt - c.t)} · คอยเฝ้าไว้ ระวังปลาขโมยไข่`, 4000);
    if (!preyKinds(f).length) return playHint('🙅 ปลากินพืชไม่กินไข่ปลา');
    P.tgt = { clutch: c }; P.auto = false; pop('🎯', c.pos.clone().add(tmp.set(0, 1, 0)), 1); return playHint(`🎯 เล็งไข่ของ ${c.momName} แล้ว · กด 🍽️ / F เพื่อไปกิน`, 5000); }
  const g = ray.intersectObject(seabedMesh, false)[0]; if (!g) return;
  let best = null, bd = 7;
  for (const it of items) if (edibleItem(f, it)){ const d = Math.hypot(it.pos.x - g.point.x, it.pos.z - g.point.z); if (d < bd){ bd = d; best = { item: it }; } }
  if (!best && eats(f, 'herb')) for (const p of patches) if (p.b > .05){ const d = Math.hypot(p.x - g.point.x, p.z - g.point.z); if (d < bd + 3){ bd = d; best = { patch: p }; } }
  if (best){ P.tgt = best; P.auto = false; pop('🎯', tgtPos(f, best).clone().add(tmp.set(0, .8, 0)), 1); return playHint(`🎯 เล็ง ${tgtName(best)} แล้ว · กด 🍽️ / F เพื่อว่ายไปกิน`, 5000); }
}
const mateOk = (f, o) => o !== f && o.gender !== f.gender && o.adult && (f.species.length || o.species.length ? o.species.some(id => f.species.includes(id)) : o.role === f.role);
function playMate(){
  const f = P.f; if (!f) return; if (P.sleep) playSleep(false);
  if (f.spawn) return playHint(f.spawn.ph === 'lay' ? `🥚 กำลังวางไข่ ${f.spawn.i}/${f.spawn.eggs.length} ฟอง…` : `💞 กำลังเกี้ยวกับ ${(f === f.spawn.mom ? f.spawn.dad : f.spawn.mom).name}…`);
  if (!f.adult) return playHint(`🐣 ยังเป็นลูกปลา · โตเต็มวัยอีก ${fmtWait(f.R.adult - f.age)}`);
  if (f.sterile) return playHint('🚫 คุณเป็นลูกผสมที่เป็นหมัน มีลูกไม่ได้ · ไปช่วยเลี้ยงหลาน ๆ หรือเปลี่ยนไปเล่นตัวอื่นแทน', 5000);
  if (!canBreedMore(f)) return playHint(`💞 ผสมพันธุ์ครบ ${breedLimit(f)} ครั้งตามที่ตั้งไว้ในสายพันธุ์แล้ว`);
  const wait = breedCool(f)*(f.gender === 'f' ? 1 : .5) - (S.day - f.lastBred); if (wait > 0) return playHint(`⏳ เพิ่งผสมพันธุ์ไป พักอีก ${fmtWait(wait)}`);
  if (f.energy < 40) return playHint('⚡ พลังงานไม่พอ (ต้อง 40 ขึ้นไป) ไปกินก่อน');
  if (fishes.length + eggCount() >= MAX - 1) return playHint(`🌊 ทะเลเต็มแล้ว (${MAX} ตัว)`);
  const ready = o => !o.spawn && o.energy > 30 && canBreedMore(o) && S.day - o.lastBred >= breedCool(o)*(o.gender === 'f' ? 1 : .5);
  let mate = null, md = 5 + f.cur + 2, near = null, nd = 1e9;
  for (const o of fishes){ if (!mateOk(f, o)) continue; const d = o.pos.distanceTo(f.pos) - o.cur*.5;
    if (d < nd && ready(o)){ nd = d; near = o; }
    if (d < md && ready(o) && (!mate || o.id === f.partnerId)){ md = d; mate = o; } }
  if (!mate){
    if (!near) return playHint(`💔 ไม่มีคู่ที่พร้อม (ต้องเป็น${f.gender === 'm' ? 'ตัวเมีย ♀' : 'ตัวผู้ ♂'} พันธุ์เดียวกัน โตแล้ว และไม่ได้เพิ่งผสมพันธุ์)`);
    pop('💗', near.pos.clone().add(tmp.set(0, near.cur*.5 + .5, 0)), 1.2);
    return playHint(`💗 คู่ที่ใกล้สุด: ${near.name} ${near.gender === 'f' ? '♀' : '♂'} ห่าง ${Math.round(nd)} ม. · ว่ายไปหาแล้วกด 💕`, 5000);
  }
  const mom = f.gender === 'f' ? f : mate, dad = mom === f ? mate : f;
  const [b0, b1] = broodRange(mom), n = b0 + Math.floor(Math.random()*(b1 - b0 + 1));
  if (P.sleep) playSleep(false); stopAuto();
  startSpawn(mom, dad, n, true);
  playHint(`💞 เริ่มเกี้ยวกับ ${mate.name} · ว่ายวนขึ้นลงด้วยกัน แล้วจะวางไข่ ${n} ฟองตรงนี้`, 8000);
}
function playKids(){
  const f = P.f; if (!f) return; if (P.sleep) playSleep(false);
  const kids = fishes.filter(o => !o.adult && myKid(o)), eggs = clutches.filter(c => c.momId === f.id || c.dadId === f.id).reduce((a, c) => a + c.eggs.length, 0);
  if (!kids.length) return playHint(eggs ? `🥚 ไข่ของคุณ ${eggs} ฟองยังไม่ฟัก · รอหน่อยนะ` : '👶 ยังไม่มีลูกตัวเล็ก · ผสมพันธุ์ก่อน 💕');
  P.callT = Tm + 20; let fed = 0;
  for (const k of kids){ k.state = 'wander'; k.prey = k.food = null; k.wT = 0;
    if (k.pos.distanceTo(f.pos) < 10 + f.cur*2 && k.energy < 90 && f.energy > 25){ k.energy = Math.min(100, k.energy + 25); f.energy -= 4; fed++; pop('🍼', k.pos.clone().add(tmp.set(0, k.cur*.4 + .2, 0)), .7); } }
  pop('👶', f.pos.clone().add(tmp.set(0, f.cur*.4 + .3, 0)), f.cur*.5 + .4);
  playHint(`👶 เรียกลูก ${kids.length} ตัวมาหา${fed ? ` · ป้อนอาหารแล้ว ${fed} ตัว (⚡ -${fed*4})` : ' · ลูกที่อยู่ใกล้ ๆ จะได้ป้อนอาหาร กดอีกครั้งเมื่อมาถึง'}`, 5000);
}
// heads-up display: energy, stamina, age, kids, and a hint about what is around
/* ----- 🎯 missions while playing a fish (each one also unlocks a ⭐ achievement the first time) ----- */
const MISSIONS = [
  { k: 'mEat', ico: '🍽️', t: 'กินอาหาร 5 ครั้ง', g: 5 }, { k: 'mSurvive', ico: '🛟', t: 'รอดชีวิต 1 วันในเกม', g: 1 },
  { k: 'mSpawn', ico: '💕', t: 'ผสมพันธุ์และวางไข่', g: 1 }, { k: 'mGuard', ico: '🛡️', t: 'ไล่ปลาขโมยไข่', g: 1 },
  { k: 'mNight', ico: '🌙', t: 'นอนหลับตอนกลางคืน', g: 1 }, { k: 'mRaise', ico: '🐣', t: 'เลี้ยงลูกโตเต็มวัย 3 ตัว', g: 3 } ];
function misAdd(k, n = 1){ if (!P.f || !P.mis) return; const m = MISSIONS.find(x => x.k === k); if (!m || (P.mis[k] || 0) >= m.g) return;
  P.mis[k] = Math.min(m.g, (P.mis[k] || 0) + n); P.hudT = 0;
  if (P.mis[k] >= m.g){ D.stat(k); toast(`🎯 ภารกิจสำเร็จ: ${m.ico} <b>${m.t}</b>${MISSIONS.every(x => (P.mis[x.k] || 0) >= x.g) ? ' · 🏆 ครบทุกภารกิจแล้ว!' : ''}`, null, 5000); log(`🎯 ${P.f.name} (คุณ) ทำภารกิจ "${m.t}" สำเร็จ`); } }
function misTick(f){
  misAdd('mSurvive', Math.max(0, S.day - P.start - (P.mis.mSurvive || 0)));
  if (P.sleep && isNight()){ P.nightT += S.day - P.lastDay; if (P.nightT >= .06) misAdd('mNight'); } P.lastDay = S.day;
  for (const o of fishes){ if (!myKid(o)) continue; if (!o.adult) P.young.add(o.id); else if (P.young.has(o.id) && !P.grown.has(o.id)){ P.grown.add(o.id); misAdd('mRaise'); pop('🎓', o.pos.clone().add(tmp.set(0, o.cur*.5 + .3, 0)), o.cur*.6 + .3); playHint(`🎓 ${o.name} ลูกของคุณโตเต็มวัยแล้ว!`, 4000); } }
}
function misHtml(){ if (P.misHide) return `<div class="mh" id="pMisT">🎯 ภารกิจ ${MISSIONS.filter(m => (P.mis[m.k] || 0) >= m.g).length}/${MISSIONS.length} ▸</div>`;
  return `<div class="mh" id="pMisT">🎯 ภารกิจ ${MISSIONS.filter(m => (P.mis[m.k] || 0) >= m.g).length}/${MISSIONS.length} ▾</div>` + MISSIONS.map(m => { const v = P.mis[m.k] || 0, done = v >= m.g;
    return `<span class="${done ? 'ok' : ''}">${done ? '✅' : m.ico} ${m.t}${done ? '' : m.g > 1 ? ` ${Math.floor(v)}/${m.g}` : m.k === 'mSurvive' ? ` ${Math.floor(v*100)}%` : ''}</span>`; }).join(''); }
function playHud(rdt){
  P.hudT -= rdt; if (P.hudT > 0) return; P.hudT = .25;
  const f = P.f; if (!f) return;
  const bar = (v, col) => `<span class="pbar"><i style="width:${clamp(v, 0, 100)}%;background:${col}"></i></span>`;
  const kids = fishes.filter(o => myKid(o)), small = kids.filter(o => !o.adult).length;
  const eggs = clutches.filter(c => c.momId === f.id || c.dadId === f.id).reduce((a, c) => a + c.eggs.length, 0);
  let auto = '';
  { let th = null, td = 14; for (const o of fishes){ if (o === f || !dietOf(o).some(k => PREY[k] === f.role)) continue; const d = o.pos.distanceTo(f.pos); if (d < td && o.cur > f.cur*.77){ td = d; th = o; } }
    if (th) auto = `⚠️ ${th.R.ico} ${th.name} อยู่ใกล้ (${Math.round(td)} ม.)${th.prey === f ? ' กำลังไล่คุณ!' : ''} · 🏃 วิ่งหนี!`;
    else if (f.energy < 30) auto = '😵 หิวมาก! กด 🍽️ เมื่ออยู่ใกล้อาหาร';
    else if (P.stam < 20 && !P.sleep) auto = '😮‍💨 แรงใกล้หมด กด 😴 นอนพัก'; }
  $('pHead').innerHTML = `<img src="${f.thumb}"><div style="min-width:0"><b>${esc(f.name)}</b> ${gsym(f.gender)} ${dietIco(f)} <span class="muted">${esc(spName(f.species))} · รุ่น ${f.gen}</span>
    <div class="muted">${STATE_TH[f.state] || ''} · 🎂 ${f.age.toFixed(1)}/${Math.round(f.life)} วัน${f.adult ? '' : ' 🐣'} · 👶 ลูก ${kids.length}${small ? ` (เล็ก ${small})` : ''}${eggs ? ` · 🥚 ${eggs}` : ''}${dietOf(f).some(k => PREY[k]) ? ` · 🎯 ${f.kills}` : ''}</div></div>`;
  $('pBars').innerHTML = `<span title="พลังงาน (หิว)">⚡ ${bar(f.energy, f.energy > 50 ? 'var(--ok)' : f.energy > 25 ? 'var(--acc2)' : 'var(--bad)')}</span><span title="แรง (ใช้ตอนวิ่ง ฟื้นตอนนอน)">💪 ${bar(P.stam, '#4fd1ff')}</span>`;
  $('pHint').textContent = P.hintT > Tm ? P.hint : auto || (P.sleep ? '😴 หลับอยู่ · ขยับเพื่อตื่น' : '');
  $('pSleep').classList.toggle('on', P.sleep);
  misTick(f); $('pMis').innerHTML = misHtml(); $('pMisT').onclick = () => { P.misHide = !P.misHide; P.hudT = 0; };
}
$('playBtn').onclick = () => { if (P.f) return playEnd(); if (sel) return playAs(sel); if (!fishes.length) return toast('ยังไม่มีปลาในทะเล ลองสร้างปลาหรือปล่อยปลาตัวอย่างก่อน');
  toast('🎮 เลือกปลาที่อยากเป็นก่อน (คลิกปลาในทะเลหรือในรายชื่อด้านขวา) แล้วกด <b>🎮 สวมบทบาท</b> · หรือ', { label: '🎲 สุ่มให้เลย', fn: () => playAs(fishes[Math.floor(Math.random()*fishes.length)]) }, 8000); };
$('pX').onclick = () => playEnd();
$('pEat').onclick = playEat; $('pSleep').onclick = () => playSleep(); $('pMate').onclick = playMate; $('pKids').onclick = playKids;
const holdBtn = (id, on, off) => { const b = $(id); b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_){} on(); b.classList.add('on'); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => { off(); b.classList.remove('on'); }); };
holdBtn('pRun', () => P.run = true, () => P.run = false); holdBtn('pUp', () => P.up = 1, () => P.up = 0); holdBtn('pDown', () => P.up = -1, () => P.up = 0);
{ // 🕹️ on-screen stick
  const pad = $('joy'), knob = $('joyKnob'); let id = null;
  const move = e => { const r = pad.getBoundingClientRect(), R0 = r.width/2; let x = (e.clientX - r.left - R0)/R0, y = (e.clientY - r.top - R0)/R0; const l = Math.hypot(x, y); if (l > 1){ x /= l; y /= l; }
    P.joy.x = x; P.joy.y = y; knob.style.transform = `translate(${x*R0*.6}px,${y*R0*.6}px)`; };
  pad.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; try { pad.setPointerCapture(id); } catch (_){} move(e); });
  pad.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(ev, e => { if (e.pointerId !== id) return; id = null; P.joy.x = P.joy.y = 0; knob.style.transform = ''; });
}
addEventListener('keydown', e => { if (!P.f || e.repeat || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === 'f') playEat(); else if (k === 'z') playSleep(); else if (k === 'x') playMate(); else if (k === 'g') playKids(); else if (k === 'escape') playEnd();
  if (k === ' ' || k.startsWith('arrow')) e.preventDefault(); });

/* ===================== ⚙️ graphics quality (auto picks by how fast this device runs) ===================== */
const QUAL = {
  high: { pr: 2, dist: 1e9, fog: .016, surf: 1, cap: 0, lod: 1 },
  mid:  { pr: 1.25, dist: 85, fog: .016, surf: 2, cap: 0, lod: 1.6 },
  low:  { pr: .7, dist: 60, fog: .021, surf: 4, cap: 30, lod: 2.6 } };
const QORD = ['low', 'mid', 'high'];
let qMode = localStorage.getItem('seaQ') || 'auto', qLv = 'mid', Q = QUAL.mid, qFrames = 0, qWork = 0, qT0 = performance.now(), qChanged = 0, qGap = 0, qLast = 0;
function applyQ(lv){ qLv = lv; Q = QUAL[lv]; document.body.dataset.q = lv; if (!aq.active) R.setPixelRatio(Math.min(devicePixelRatio, Q.pr)); scene.fog.density = Q.fog;
  for (const f of fishes) f.lod = -1; }
function setQMode(m){ qMode = m; localStorage.setItem('seaQ', m); $('qSel').value = m; applyQ(m === 'auto' ? qLv : m); qChanged = performance.now(); }
function qTick(now){ if (qLast) qGap = Math.max(qGap, now - qLast); qLast = now; const el = now - qT0; if (el < 3000) return;
  const fps = qFrames*1000/el, work = qWork/Math.max(1, qFrames), gap = qGap; qFrames = 0; qWork = 0; qT0 = now; qGap = 0;
  $('fpsT').textContent = `${Math.round(fps)} fps${qMode === 'auto' ? ' · ' + { low: 'ต่ำ', mid: 'กลาง', high: 'สูง' }[qLv] : ''}`;
  if (qMode !== 'auto' || !ready || document.hidden || gap > 400 || now - qChanged < 6000) return;   // skip loading hitches and hidden tabs
  const i = QORD.indexOf(qLv);
  if ((fps < 26 || work > 30) && i > 0){ applyQ(QORD[i - 1]); qChanged = now; }
  else if (fps > 50 && work < 9 && i < 2 && now - qChanged > 20000){ applyQ(QORD[i + 1]); qChanged = now; } }
$('qSel').onchange = e => setQMode(e.target.value);

/* ===================== main loop ===================== */
let last = performance.now(), uiAcc = 0, visAcc = 0;
function simTick(rdt){
  Tm += rdt; frame++; causU.value = Tm;
  const steps = S.speed > 2 ? 2 : 1, sdt = rdt*SPEEDS[S.speed]/steps;
  for (let s = 0; s < steps && sdt > 0; s++){
    const dd = sdt/DAY_S, prev = Math.floor(S.day); S.day += dd;
    if (Math.floor(S.day) > prev) newDay();
    // mid/low quality: tiny far-away fish think and move every other frame (with a double time step)
    const half = qLv !== 'high';
    for (const f of fishes.slice()){ if (f.gone) continue; if (half && f.far && (frame + f.id) % 2) continue; const k = half && f.far ? 2 : 1; updateFish(f, sdt*k, dd*k); }
    updateWorld(sdt, dd);
  }
  return sdt;
}
function loop(now){
  requestAnimationFrame(loop);
  if (Q.cap && !aq.active && now - last < 1000/Q.cap - 4) return;   // low quality: 30 frames a second is enough
  const w0 = performance.now(); qFrames++;
  const rdt = Math.min(.05, (now - last)/1000); last = now;
  if (ar.active){ ar.frame(rdt); return; }
  if (aq.xr) return;   // the headset loop runs the sea itself
  const sdt = simTick(rdt);
  if (aq.active){ aq.frame(rdt); uiAcc += rdt; if (uiAcc > 1){ uiAcc = 0; eggBtnText(); clockText(); } return; }
  if (!sdt) for (const f of fishes) f.group.position.copy(f.pos);
  // camera: keys, follow, stay in the water
  if (keys.size && !P.f){
    const fw = new THREE.Vector3(); cam.getWorldDirection(fw); fw.y = 0; fw.normalize(); const rt = new THREE.Vector3().crossVectors(fw, new THREE.Vector3(0, 1, 0));
    const sp = (keys.has('shift') ? 25 : 9)*rdt, mv = new THREE.Vector3();
    if (keys.has('w')) mv.add(fw); if (keys.has('s')) mv.sub(fw); if (keys.has('d')) mv.add(rt); if (keys.has('a')) mv.sub(rt); if (keys.has('e')) mv.y += 1; if (keys.has('q')) mv.y -= 1;
    if (mv.lengthSq()){ mv.normalize().multiplyScalar(sp); ctl.target.add(mv); cam.position.add(mv); follow = false; }
  }
  if (P.f){ const d = P.f.pos.clone().sub(ctl.target).multiplyScalar(Math.min(1, rdt*6)); ctl.target.add(d); cam.position.add(d); playHud(rdt); }
  else if (follow && sel){ const d = sel.pos.clone().sub(ctl.target).multiplyScalar(Math.min(1, rdt*3)); ctl.target.add(d); cam.position.add(d); }
  ctl.target.y = clamp(ctl.target.y, seabed(ctl.target.x, ctl.target.z) + .5, -1); cam.position.y = clamp(cam.position.y, seabed(cam.position.x, cam.position.z) + .4, -.3);
  ctl.update();
  const depth = clamp(-cam.position.y/50, 0, 1); scene.fog.color.setRGB(lerp(.09, .03, depth), lerp(.42, .2, depth), lerp(.62, .36, depth)); const dk = dayK(); scene.fog.color.multiplyScalar(.3 + .7*dk); scene.background.copy(scene.fog.color); sun.intensity = 1.7*(.1 + .9*dk); hemi.intensity = 1.15*(.32 + .68*dk);
  if (frame % Q.surf === 0){ const p = surf.geometry.attributes.position; for (let i = 0; i < p.count; i++){ const x = p.getX(i), z = p.getZ(i); p.setY(i, Math.sin(x*.08 + Tm*.9)*.4 + Math.cos(z*.11 + Tm*.7 + x*.03)*.3); } p.needsUpdate = true; }
  for (const m of rays){ m.position.set(Math.round(cam.position.x/40)*40 + m.userData.off.x, m.userData.off.y, Math.round(cam.position.z/40)*40 + m.userData.off.z); m.material.opacity = .03 + .025*Math.sin(Tm*.4 + m.userData.ph); }
  { const p = snow.geometry.attributes.position.array, c = cam.position; for (let i = 0; i < p.length; i += 3){ p[i+1] -= rdt*.05; for (let k = 0; k < 3; k++){ const cc = k === 0 ? c.x : k === 1 ? c.y : c.z; let v = p[i+k]; if (v < cc - 30) v += 60; else if (v > cc + 30) v -= 60; p[i+k] = v; } } snow.geometry.attributes.position.needsUpdate = true; }
  updateMarkers();
  const mk = sel || (P.f && P.tgt?.fish && fishes.includes(P.tgt.fish) ? P.tgt.fish : null);   // 🎮 the prey you aimed at gets the marker
  if (mk){ marker.visible = true; marker.position.copy(mk.pos).add(tmp.set(0, mk.cur*.3 + (S.labels ? clamp(cam.position.distanceTo(mk.pos)*.028, .25, 3)*1.4 : 0) + .5, 0)); marker.scale.setScalar(clamp(cam.position.distanceTo(mk.pos)*.03, .3, 5)); } else marker.visible = false;
  updatePops(rdt);
  visAcc += rdt; if (visAcc > .5){ visAcc = 0; kelpVisual(); }
  uiAcc += rdt;
  if (uiAcc > 1){ uiAcc = 0; if ($('eggModal').style.display === 'flex') renderEggs(); eggBtnText(); balance(); renderChain(); renderList(); liveInfo(); clockText(); }
  drawBadges(); R.render(scene, cam); qWork += performance.now() - w0; qTick(now);
}
function clockText(){ const tod = S.day % 1, h = Math.floor(tod*24), m = Math.floor((tod*24 - h)*60); $('dayTxt').textContent = `วันที่ ${dayNum()}`; $('clock').textContent = `${isNight() ? '🌙' : '☀️'} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; }
function newDay(){
  balance();
  if (bal.complete && bal.score >= 70){ S.streak++; D.stat('balanceDays'); D.setMax('streak', S.streak); if (S.streak > 1) toast(`🌿 ทะเลสมดุลติดต่อกัน ${S.streak} วันแล้ว!`); }
  else if (S.streak){ toast(`⚖️ ทะเลเสียสมดุล (คะแนน ${bal.score}) สถิติต่อเนื่องเริ่มนับใหม่`); S.streak = 0; }
  log(`🌅 เริ่มวันที่ ${dayNum()} · 🌿${bal.H} 🐟${bal.Sm} 🦈${bal.B} · สาหร่าย ${Math.round(bal.algae*100)}% · สมดุล ${bal.score}`);
  extras.tick(); save();
}
clockText(); setQMode(qMode);
load().then(() => { requestAnimationFrame(loop); if (/^#vr/.test(location.hash)) aq.deep(); else if (/^#ar/.test(location.hash)) ar.deepLink(); });   // scanned the QR: straight into the aquarium
