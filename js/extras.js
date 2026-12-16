// 📖 collection book + achievements · 📷 photo mode & album · 📤 share / import fish & creatures
import { $, makeCanvas, loadImg, uiConfirm, uiSaveImage, fmtLen } from './util.js';
import { kvGet, kvSet } from './store.js';

const ACH = [
  ["aquarium", 1, "🐠", "เดินชมอควาเรียม", "เข้าอควาเรียมอุโมงค์ครั้งแรก", 1],
  ['made', 1, '🧬', 'ปลาตัวแรกของฉัน', 'สร้างปลาเอง 1 ตัว', 1], ['made', 5, '🎨', 'นักออกแบบปลา', 'สร้างปลาเอง 5 ตัว', 2], ['made', 20, '🖌️', 'ศิลปินใต้น้ำ', 'สร้างปลาเอง 20 ตัว', 4],
  ['hatched', 1, '🐣', 'ลูกปลาตัวแรก', 'ให้ลูกปลาฟักออกจากไข่', 1], ['hatched', 10, '👨‍👩‍👧', 'ครอบครัวใหญ่', 'ลูกปลาฟัก 10 ตัว', 2], ['hatched', 50, '🏡', 'ฟาร์มเพาะพันธุ์', 'ลูกปลาฟัก 50 ตัว', 4],
  ['mutants', 1, '✨', 'กลายพันธุ์!', 'ได้ลูกปลากลายพันธุ์ 1 ตัว', 2], ['mutants', 5, '🌈', 'นักล่าสีหายาก', 'ได้ลูกปลากลายพันธุ์ 5 ตัว', 3],
  ['gen', 3, '🌳', 'สามรุ่น', 'มีปลารุ่นที่ 3', 2], ['gen', 10, '👑', 'ราชวงศ์ปลา', 'มีปลารุ่นที่ 10', 5],
  ['speciesN', 3, '📘', 'นักสะสมสายพันธุ์', 'มีสายพันธุ์ 3 สายพันธุ์', 1], ['speciesN', 8, '📚', 'สารานุกรมปลา', 'มีสายพันธุ์ 8 สายพันธุ์', 3],
  ['oceanPop', 10, '🌊', 'ทะเลเริ่มคึกคัก', 'มีปลาในทะเล 10 ตัว', 1], ['oceanPop', 50, '🐠', 'แนวปะการังมีชีวิต', 'มีปลาในทะเล 50 ตัว', 3], ['oceanPop', 100, '🌏', 'เจ้าแห่งมหาสมุทร', 'มีปลาในทะเลครบ 100 ตัว', 6],
  ['giant', 10, '🐋', 'ยักษ์ใหญ่ใต้ทะเล', 'มีปลายาว 10 เมตรขึ้นไป', 2], ['giant', 30, '🦑', 'อสูรกายแห่งทะเลลึก', 'มีปลายาว 30 เมตรขึ้นไป', 4],
  ['photos', 1, '📷', 'ช่างภาพมือใหม่', 'ถ่ายรูป 1 รูป', 1], ['photos', 10, '🖼️', 'ช่างภาพใต้น้ำ', 'ถ่ายรูป 10 รูป', 2], ['photos', 30, '🏆', 'ช่างภาพสารคดี', 'ถ่ายรูป 30 รูป', 3],
  ['shares', 1, '📤', 'แบ่งปันความสุข', 'แชร์ปลาหรือสัตว์ 1 ครั้ง', 1],
  ['hunts', 1, '🎯', 'ห่วงโซ่เริ่มหมุน', 'ผู้ล่าล่าเหยื่อสำเร็จ 1 ครั้ง', 1], ['hunts', 50, '🦈', 'นักล่าแห่งท้องทะเล', 'ผู้ล่าล่าเหยื่อสำเร็จ 50 ครั้ง', 3],
  ['chain', 1, '🔺', 'ห่วงโซ่ครบ 3 ชั้น', 'มีปลากินพืช ปลากินเนื้อเล็ก และนักล่าใหญ่พร้อมกัน', 1],
  ['balanceDays', 3, '⚖️', 'ทะเลสมดุล', 'ทะเลสมดุลรวม 3 วัน', 2], ['balanceDays', 20, '🌿', 'ผู้รักษาสมดุล', 'ทะเลสมดุลรวม 20 วัน', 4],
  ['streak', 7, '🏅', 'สมดุลทั้งสัปดาห์', 'ทะเลสมดุลติดต่อกัน 7 วัน', 5],
  ['eggs', 1, '🥚', 'ไข่ฟองแรก', 'แม่ปลาวางไข่ในทะเล', 1], ['pairs', 3, '💍', 'แม่สื่อ', 'จับคู่ปลา 3 คู่', 1], ['hybrids', 1, '🧪', 'ลูกผสมตัวแรก', 'ได้ลูกผสมข้ามสายพันธุ์', 2],
  ['coral', 1, '🪸', 'สถาปนิกแนวปะการัง', 'วางแนวปะการัง 1 แห่ง', 1], ['plant', 3, '🌱', 'ชาวสวนใต้ทะเล', 'ปลูกดงสาหร่าย 3 ดง', 1], ['feed', 10, '🍤', 'มือโปรยอาหาร', 'โปรยอาหาร 10 ครั้ง', 1], ['catch', 5, '🎣', 'ชาวประมงผู้ดูแล', 'จับปลาออกเพื่อคุมสมดุล 5 ตัว', 1],
  ['mEat', 1, '🍽️', 'นักกินตัวยง', '🎮 ร่วมเล่น: กินอาหาร 5 ครั้ง', 1], ['mSurvive', 1, '🛟', 'ผู้รอดชีวิต', '🎮 ร่วมเล่น: รอดชีวิต 1 วันในเกม', 2], ['mSpawn', 1, '💞', 'รักใต้ทะเล', '🎮 ร่วมเล่น: ผสมพันธุ์และวางไข่', 1],
  ['mGuard', 1, '🛡️', 'ผู้พิทักษ์รัง', '🎮 ร่วมเล่น: ไล่ปลาขโมยไข่', 2], ['mNight', 1, '🌙', 'หลับฝันดี', '🎮 ร่วมเล่น: นอนหลับตอนกลางคืน', 1], ['mRaise', 1, '🎓', 'พ่อแม่ดีเด่น', '🎮 ร่วมเล่น: เลี้ยงลูกโตเต็มวัย 3 ตัว', 3],
].map(([k, g, ico, n, d, s]) => ({ id: `${k}_${g}`, k, g, ico, n, d, s }));
const RANKS = [[0, 'มือใหม่หัดเลี้ยง 🐣'], [5, 'นักเลี้ยงปลา 🐟'], [15, 'นักผสมพันธุ์ 🧬'], [30, 'ผู้พิทักษ์ท้องทะเล 🌊'], [50, 'ตำนานแห่งมหาสมุทร 🐉'], [80, 'เทพเจ้าแห่งท้องทะเล 🔱']];
const rankOf = s => RANKS.filter(r => s >= r[0]).pop()[1];
const nextRank = s => RANKS.find(r => r[0] > s);

export function initExtras(D){
  // D: { getView(), dayNum(), creative(), toast, log, species(), archive(), oceanRecs(), speciesName(ids), importFish(obj), importCreature(obj), aliveCount() }
  const E = { stats: {}, ach: {}, stars: 0 };
  let album = [];
  kvGet('photos').then(a => { album = a || []; }).catch(() => {});

  /* ---------- stats & achievements ---------- */
  function stat(k, n = 1){ E.stats[k] = (E.stats[k] || 0) + n; check(); }
  function setMax(k, v){ if (v > (E.stats[k] || 0)){ E.stats[k] = v; check(); } }
  function check(){
    for (const a of ACH) if (!E.ach[a.id] && (E.stats[a.k] || 0) >= a.g){
      E.ach[a.id] = D.dayNum(); E.stars += a.s;
      D.toast(`🏆 ปลดล็อกความสำเร็จ: ${a.ico} <b>${a.n}</b> +⭐${a.s}`, { label: '📖 ดู', fn: () => openBook('ach') }, 7000); D.log(`🏆 ความสำเร็จ: ${a.n}`);
    }
    hud();
  }
  function tick(){ hud(); }
  function hud(){ const el = $('starTxt'); if (el){ el.innerHTML = `⭐ ${E.stars} · ${rankOf(E.stars)}`; } }

  /* ---------- 📖 book ---------- */
  let tab = 'ach';
  function openBook(t){ if (t && t !== 'quest') tab = t; $('bookModal').style.display = 'flex'; renderBook(); }
  function renderBook(){
    document.querySelectorAll('[data-bt]').forEach(b => b.classList.toggle('on', b.dataset.bt === tab));
    const nr = nextRank(E.stars);
    $('bookHead').innerHTML = `<b style="font-size:18px">⭐ ${E.stars}</b> · ${rankOf(E.stars)}${nr ? ` <span class="muted">(อีก ${nr[0] - E.stars} ⭐ เป็น ${nr[1]})</span>` : ''}`;
    const body = $('bookBody');
    if (tab === 'ach'){
      const n = ACH.filter(a => E.ach[a.id]).length;
      body.innerHTML = `<h3>📊 สถิติของฉัน</h3><div class="stgrid">${[['made','🧬 สร้างปลา'],['hatched','🐣 ลูกปลาฟัก'],['mutants','✨ กลายพันธุ์'],['gen','🌳 รุ่นสูงสุด'],['oceanPop','🌊 ปลาในทะเลสูงสุด'],['hunts','🎯 ล่าสำเร็จ'],['balanceDays','⚖️ วันสมดุล'],['streak','🏅 สมดุลต่อเนื่องสูงสุด'],['plant','🌱 ปลูกสาหร่าย'],['catch','🎣 จับปลา'],['giant','🐋 ตัวใหญ่สุด (ม.)'],['photos','📷 รูปที่ถ่าย'],]
          .map(([k, l]) => `<div><span class="muted">${l}</span><b>${k === 'giant' ? (E.stats[k] ? fmtLen(E.stats[k]) : '-') : (E.stats[k] || 0)}</b></div>`).join('')}</div>`
        + `<h3>🏆 ความสำเร็จ ${n}/${ACH.length}</h3><div class="achgrid">${ACH.map(a => { const got = E.ach[a.id], p = Math.min(a.g, E.stats[a.k] || 0);
        return `<div class="ach ${got ? 'got' : ''}"><div class="ico">${got ? a.ico : '🔒'}</div><b>${a.n}</b><div class="muted">${a.d}</div><div class="bar"><i style="width:${p/a.g*100}%"></i></div><div class="muted">${got ? `ได้เมื่อวันที่ ${got} · ⭐${a.s}` : `${a.k === 'giant' ? fmtLen(p) + ' / ' + fmtLen(a.g) : p + '/' + a.g} · ⭐${a.s}`}</div></div>`; }).join('')}</div>`;
    }
    if (tab === 'species'){
      const arc = D.archive(), sp = D.species(), oc = D.oceanRecs();
      const cards = sp.map(s => {
        const pure = arc.filter(a => a.species && a.species.length === 1 && a.species[0] === s.id), any = arc.filter(a => a.species && a.species.includes(s.id));
        const ex = pure[0] || any[0], inOc = oc.filter(r => r.species.includes(s.id)).length;
        const alive = any.filter(a => a.status === 'alive').length;
        return `<div class="sp-card"><div class="dot" style="background:${s.color};position:absolute;top:8px;right:8px"></div>${ex ? `<img src="${ex.thumb}">` : '<div style="height:60px;font-size:34px;text-align:center">❔</div>'}<b>${s.name}</b>
          <div class="muted">เคยมี ${any.length} ตัว · ยังอยู่ ${alive} · ในทะเล ${inOc}</div></div>`; }).join('');
      const combos = new Map(); for (const a of arc) if (a.species && a.species.length > 1){ const k = a.species.join(','); if (!combos.has(k)) combos.set(k, a); }
      body.innerHTML = `<h3>📘 สายพันธุ์ที่ค้นพบ (${sp.length})</h3><div class="spgrid">${cards || '<span class="muted">ยังไม่มี</span>'}</div>
        <h3>🧬 ลูกผสมที่เคยเกิด (${combos.size})</h3><div class="spgrid">${[...combos].map(([k, a]) => `<div class="sp-card"><img src="${a.thumb}"><b>${D.speciesName(k.split(',').map(Number))}</b><div class="muted">${a.name}</div></div>`).join('') || '<span class="muted">ยังไม่มีลูกผสม ลองจับคู่ปลาต่างสายพันธุ์ดูสิ</span>'}</div>`;
    }
    if (tab === 'sea'){
      const oc = D.oceanRecs(), b = D.chain ? D.chain() : null, big = [...oc].sort((a, b) => b.len - a.len).slice(0, 5), hunters = oc.filter(r => r.kills).sort((a, b) => b.kills - a.kills).slice(0, 5);
      const ROW = [['big', '🦈', 'ปลากินเนื้อขนาดใหญ่', 'ผู้ล่าสูงสุด'], ['small', '🐟', 'ปลากินเนื้อขนาดเล็ก', 'ล่าปลากินพืช'], ['herb', '🌿', 'ปลากินพืช / สาหร่าย / ซาก', 'ฐานของห่วงโซ่']];
      body.innerHTML = `<h3>🔺 ห่วงโซ่อาหารตอนนี้ ${b ? `<span class="muted">· สมดุล ${b.score}/100 · ติดต่อกัน ${D.streak()} วัน</span>` : ''}</h3>
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px">${ROW.map(([k, ico, n, d], i) => { const fs = oc.filter(r => r.role === k);
          return `${i ? '<div style="font-size:18px">⬆️</div>' : ''}<div class="qrow" style="width:${50 + i*22}%;justify-content:center;flex-wrap:wrap">${ico} <b>${n}</b> <span class="muted">${d}</span> <b style="font-size:18px">${fs.length}</b>
            <span>${fs.slice(0, 8).map(r => `<img src="${r.thumb}" title="${r.name}" style="width:44px;height:22px;object-fit:contain">`).join('')}</span></div>`; }).join('')}
          <div class="muted">⬆️ 🌱 สาหร่าย ${b ? Math.round(b.algae*100) + '%' : ''} · 🍤 อาหารที่โปรย · 🦴 ซากปลา</div></div>
        <h3>🎯 นักล่าเก่งที่สุด</h3>${hunters.map((r, i) => `<div class="qrow"><span>${['🥇','🥈','🥉','4.','5.'][i]}</span><img src="${r.thumb}" style="width:64px;height:32px;object-fit:contain"><span style="flex:1">${r.name}</span><b>${r.kills} ตัว</b></div>`).join('') || '<span class="muted">ยังไม่มีใครล่าได้</span>'}
        <h3>🏅 ตัวใหญ่ที่สุดในทะเล</h3>${big.map((r, i) => `<div class="qrow"><span>${['🥇','🥈','🥉','4.','5.'][i]}</span><img src="${r.thumb}" style="width:64px;height:32px;object-fit:contain"><span style="flex:1">${r.name}</span><b>${fmtLen(r.len)}</b></div>`).join('') || '<span class="muted">ทะเลยังว่าง</span>'}`;
    }
    if (tab === 'album'){
      body.innerHTML = `<h3>🖼️ อัลบั้มรูป (${album.length}/30)</h3><div class="albgrid">${album.map((p, i) => `<figure data-ph="${i}"><img src="${p.url}"><figcaption>วันที่ ${p.d}${p.s ? ' · ' + p.s : ''}</figcaption></figure>`).join('') || '<span class="muted">ยังไม่มีรูป กด 📷 เพื่อถ่ายรูปทะเลหรือมหาสมุทร</span>'}</div>`;
      body.querySelectorAll('[data-ph]').forEach(f => f.onclick = () => showPhoto(album[+f.dataset.ph].url, +f.dataset.ph));
    }
  }
  document.querySelectorAll('[data-bt]').forEach(b => b.onclick = () => { tab = b.dataset.bt; renderBook(); });

  /* ---------- 📷 photo mode ---------- */
  const PH = { filter: 'none', frame: 'none', stamp: true };
  const FILTERS = { none: 'none', vivid: 'saturate(1.45) contrast(1.08)', sepia: 'sepia(.75) contrast(1.05)', bw: 'grayscale(1) contrast(1.15)', deep: 'hue-rotate(-12deg) saturate(1.2) brightness(.9)', dream: 'brightness(1.1) saturate(1.3) blur(.6px)' };
  function openPhoto(){ document.body.classList.add('photo'); $('photoBar').style.display = 'flex'; }
  function closePhoto(){ document.body.classList.remove('photo'); $('photoBar').style.display = 'none'; }
  $('phExit').onclick = closePhoto;
  $('phFilter').onchange = e => { PH.filter = e.target.value; document.body.style.setProperty('--phf', FILTERS[PH.filter]); };
  $('phFrame').onchange = e => { PH.frame = e.target.value; };
  $('phStamp').onchange = e => { PH.stamp = e.target.checked; };
  $('phShot').onclick = shoot;
  addEventListener('keydown', e => { if (document.body.classList.contains('photo') && (e.key === ' ' || e.key === 'Enter') && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)){ e.preventDefault(); shoot(); } if (e.key === 'Escape') closePhoto(); });
  function shoot(){
    const v = D.getView(); v.render();
    const src = v.canvas, sw = src.width, sh = src.height, k = Math.min(1, 1600/sw), w = Math.round(sw*k), h = Math.round(sh*k);
    const pad = PH.frame === 'polaroid' ? Math.round(w*.04) : 0, bottom = PH.frame === 'polaroid' ? Math.round(w*.12) : 0, film = PH.frame === 'film' ? Math.round(h*.08) : 0;
    const out = makeCanvas(w + pad*2, h + pad + Math.max(pad, bottom) + film*2), x = out.getContext('2d');
    x.fillStyle = PH.frame === 'film' ? '#111' : '#fdfbf6'; x.fillRect(0, 0, out.width, out.height);
    x.save(); x.filter = FILTERS[PH.filter]; x.drawImage(src, pad, pad + film, w, h); x.restore();
    if (PH.frame === 'film'){ x.fillStyle = '#eee'; for (let X = 10; X < out.width; X += 34){ x.fillRect(X, film*.3, 16, film*.4); x.fillRect(X, out.height - film*.7, 16, film*.4); } }
    if (PH.frame === 'round'){ const g = x.createRadialGradient(out.width/2, out.height/2, Math.min(w, h)*.35, out.width/2, out.height/2, Math.max(w, h)*.75); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,10,25,.75)'); x.fillStyle = g; x.fillRect(0, 0, out.width, out.height); }
    const subj = v.subject, day = D.dayNum();
    if (PH.stamp){
      const fs = Math.max(14, Math.round(w*.022));
      if (PH.frame === 'polaroid'){ x.fillStyle = '#333'; x.font = `${fs*1.3}px "Leelawadee UI", sans-serif`; x.fillText(subj ? `🐟 ${subj}` : '🌊 ทะเลของฉัน', pad, h + pad + bottom*.55); x.font = `${fs}px sans-serif`; x.fillStyle = '#888'; x.fillText(`วันที่ ${day} · ฟาร์มปลาของฉัน 3D`, pad, h + pad + bottom*.85); }
      else { x.font = `bold ${fs}px "Leelawadee UI", sans-serif`; x.shadowColor = 'rgba(0,0,0,.7)'; x.shadowBlur = 6; x.fillStyle = '#fff';
        x.fillText(`${subj ? '🐟 ' + subj + ' · ' : ''}🌊 ทะเลของฉัน · วันที่ ${day}`, pad + 16, pad + film + h - 16); x.shadowBlur = 0; }
    }
    const url = out.toDataURL('image/jpeg', .9);
    const fl = $('phFlash'); fl.style.opacity = 1; setTimeout(() => fl.style.opacity = 0, 90);
    album.unshift({ url, d: day, s: subj || '' }); if (album.length > 30) album.length = 30; kvSet('photos', album).catch(() => {});
    stat('photos'); showPhoto(url, 0);
  }
  function showPhoto(url, idx){
    $('photoRes').style.display = 'flex'; $('phImg').src = url;
    $('phSave').onclick = () => uiSaveImage(url, `fishfarm-${Date.now()}.jpg`);
    $('phShare').onclick = async () => { if (await shareImage(url, 'fishfarm.jpg', 'ภาพจากฟาร์มปลาของฉัน 🐠')) stat('shares'); };
    $('phDel').onclick = async () => { if (!await uiConfirm('ลบรูปนี้ออกจากอัลบั้ม?')) return; album.splice(idx, 1); kvSet('photos', album).catch(() => {}); $('photoRes').style.display = 'none'; if ($('bookModal').style.display === 'flex') renderBook(); };
  }
  async function shareImage(url, name, text){
    try {
      const blob = await (await fetch(url)).blob(), file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })){ await navigator.share({ files: [file], text }); return true; }
    } catch (e){ if (e && e.name === 'AbortError') return false; }
    uiSaveImage(url, name); return true;
  }

  /* ---------- 📤 share / 📥 import ---------- */
  async function card(rec){
    const c = makeCanvas(720, 420), x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 420); g.addColorStop(0, '#0f4c75'); g.addColorStop(1, '#06182a'); x.fillStyle = g; x.fillRect(0, 0, 720, 420);
    x.strokeStyle = 'rgba(255,255,255,.25)'; x.lineWidth = 3; x.strokeRect(12, 12, 696, 396);
    try { const img = await loadImg(rec.thumb); x.drawImage(img, 60, 40, 600, 300); } catch {}
    x.fillStyle = '#fff'; x.font = 'bold 34px "Leelawadee UI", sans-serif'; x.fillText(`${rec.kind === 'creature' ? '🐉' : '🐟'} ${rec.name}`, 36, 360);
    x.font = '20px "Leelawadee UI", sans-serif'; x.fillStyle = '#a9d8ff';
    x.fillText(`${rec.kind === 'creature' ? 'สัตว์ในจินตนาการ' : rec.speciesName || ''}${rec.len ? ' · ยาว ' + fmtLen(rec.len) : ''}${rec.gender ? (rec.gender === 'm' ? ' · ♂ ตัวผู้' : ' · ♀ ตัวเมีย') : ''}`, 36, 392);
    x.textAlign = 'right'; x.fillStyle = '#ffd27a'; x.fillText(`⭐ ${E.stars} · ฟาร์มปลาของฉัน 3D`, 690, 392);
    return c.toDataURL('image/png');
  }
  // rec: { kind:'fish'|'creature', name, thumb, len?, gender?, speciesName?, code: object to export }
  async function share(rec){
    const url = await card(rec), code = 'FISHFARM1:' + JSON.stringify(rec.code);
    $('shareModal').style.display = 'flex'; $('shCard').src = url; $('shCode').value = code;
    $('shKb').textContent = `${Math.round(code.length/1024)} KB`;
    $('shSaveCard').onclick = () => uiSaveImage(url, `${rec.name}.png`);
    $('shShareCard').onclick = async () => { if (await shareImage(url, `${rec.name}.png`, `${rec.name} จากฟาร์มปลาของฉัน 🐠`)) stat('shares'); };
    $('shCopy').onclick = async () => { try { await navigator.clipboard.writeText(code); D.toast('📋 คัดลอกรหัสแล้ว ส่งให้เพื่อนนำเข้าได้เลย'); } catch { $('shCode').select(); document.execCommand('copy'); D.toast('📋 คัดลอกรหัสแล้ว'); } stat('shares'); };
    $('shFile').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' })); a.download = `${rec.name}.fishfarm.txt`; a.click(); stat('shares'); };
  }
  function openImport(){ $('importModal').style.display = 'flex'; $('imCode').value = ''; }
  $('imFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) $('imCode').value = await f.text(); };
  $('imGo').onclick = async () => {
    const s = $('imCode').value.trim(); let o = null;
    try { o = JSON.parse(s.replace(/^FISHFARM1:/, '')); } catch { return D.toast('❌ รหัสไม่ถูกต้อง ลองคัดลอกมาใหม่ทั้งหมด'); }
    if (o.t === 'creature') return D.toast('❌ สัตว์ในจินตนาการไม่มีในเกมแล้ว นำเข้าได้เฉพาะปลา');
    const ok = o.t === 'fish' ? await D.importFish(o) : false;
    if (ok) $('importModal').style.display = 'none'; else if (ok === false) D.toast('❌ นำเข้าไม่สำเร็จ');
  };

  return { stat, setMax, tick, openBook, openPhoto, share, openImport, toJSON: () => E, load(o){ if (o){ Object.assign(E, o); delete E.quest; E.stats ||= {}; E.ach ||= {}; } hud(); } };
}
