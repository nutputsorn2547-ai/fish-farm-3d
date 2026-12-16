import { $, rand } from './util.js';
export const Music = {
  ctx: null, on: localStorage.getItem('fishtank_music') !== '0', vol: +(localStorage.getItem('fishtank_vol') ?? 60),
  init(){
    if (this.ctx) return;
    const C = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = C.createGain(); this.master.gain.value = 0;
    // underwater feel: gentle lowpass that slowly breathes
    this.lp = C.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 2200; this.lp.Q.value = .5;
    const lfo = C.createOscillator(), lfoG = C.createGain(); lfo.frequency.value = .05; lfoG.gain.value = 700; lfo.connect(lfoG); lfoG.connect(this.lp.frequency); lfo.start();
    // reverb from generated impulse
    const len = C.sampleRate * 4, ir = C.createBuffer(2, len, C.sampleRate);
    for (let ch = 0; ch < 2; ch++){ const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random()*2-1) * Math.pow(1 - i/len, 2.5); }
    this.verb = C.createConvolver(); this.verb.buffer = ir;
    const wet = C.createGain(); wet.gain.value = .55; this.verb.connect(wet); wet.connect(this.master);
    this.lp.connect(this.master); this.lp.connect(this.verb);
    // echo for chimes
    this.delay = C.createDelay(2); this.delay.delayTime.value = .55; const fb = C.createGain(); fb.gain.value = .38;
    this.delay.connect(fb); fb.connect(this.delay); this.delay.connect(this.lp);
    this.master.connect(C.destination);
    this.next = C.currentTime + .1; this.bar = 0;
    setInterval(() => this.schedule(), 250);
  },
  // Fmaj7 – Em7 – Dm9 – Cmaj7 (slow, dreamy)
  chords: [[53,57,60,64],[52,55,59,62],[50,57,60,64],[48,55,59,64]],
  scale: [60,62,64,67,69,72,74,76,79],
  hz: m => 440 * Math.pow(2, (m-69)/12),
  pad(notes, t, dur){
    const C = this.ctx;
    for (const n of notes) for (const det of [-6, 6]){
      const o = C.createOscillator(), g = C.createGain();
      o.type = 'triangle'; o.frequency.value = this.hz(n); o.detune.value = det;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.022, t + 2.5); g.gain.setValueAtTime(.022, t + dur - 1); g.gain.linearRampToValueAtTime(0, t + dur + 2.5);
      o.connect(g); g.connect(this.lp); o.start(t); o.stop(t + dur + 2.6);
    }
    const b = C.createOscillator(), bg = C.createGain(); b.type = 'sine'; b.frequency.value = this.hz(notes[0] - 12);
    bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(.06, t + 1.5); bg.gain.linearRampToValueAtTime(0, t + dur + 1.5);
    b.connect(bg); bg.connect(this.lp); b.start(t); b.stop(t + dur + 1.6);
  },
  chime(n, t, v = .07){
    const C = this.ctx;
    for (const [mul, amp, dec] of [[1, 1, 1.8], [2.01, .3, .6], [3.98, .12, .3]]){
      const o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.value = this.hz(n) * mul;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v*amp, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + dec);
      o.connect(g); g.connect(this.lp); g.connect(this.delay); o.start(t); o.stop(t + dec + .05);
    }
  },
  bubble(t, v = .05){
    const C = this.ctx, o = C.createOscillator(), g = C.createGain(), f0 = rand(300, 700);
    o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * rand(2.2, 3.5), t + .09);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + .12);
    o.connect(g); g.connect(this.lp); o.start(t); o.stop(t + .15);
  },
  schedule(){
    if (!this.ctx || this.ctx.state !== 'running') return;
    const C = this.ctx, BAR = 8;
    while (this.next < C.currentTime + 1){
      const t = this.next, ch = this.chords[this.bar % 4];
      this.pad(ch, t, BAR);
      // sparse chime melody, 16 slots per bar
      let last = this.scale[Math.floor(Math.random()*5)];
      for (let i = 0; i < 16; i++) if (Math.random() < .28){
        const opts = this.scale.filter(n => Math.abs(n - last) <= 5); last = opts[Math.floor(Math.random()*opts.length)];
        this.chime(last + (Math.random() < .2 ? 12 : 0), t + i*BAR/16 + rand(0, .05), rand(.04, .08));
      }
      // bubble trickles
      for (let i = 0; i < 3; i++) if (Math.random() < .6){ const bt = t + rand(0, BAR); for (let k = 0; k < 2 + Math.floor(Math.random()*4); k++) this.bubble(bt + k*rand(.06,.18), rand(.015,.035)); }
      this.next += BAR; this.bar++;
    }
  },
  plop(){ if (this.ctx && this.on && this.ctx.state === 'running') this.bubble(this.ctx.currentTime + rand(0, .15), .06); },
  apply(){
    $('musicBtn').textContent = this.on ? '🎵 เปิด' : '🔇 ปิด'; $('musicBtn').classList.toggle('on', this.on); $('volSl').value = this.vol;
    if (!this.ctx) return;
    const g = this.on ? (this.vol/100) * .9 : 0;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, .6);
    if (this.on && this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume();
  },
  start(){ this.init(); if (this.ctx.state === 'suspended') this.ctx.resume(); this.apply(); },
};
$('musicBtn').onclick = e => { e.stopPropagation(); Music.on = !Music.on; localStorage.setItem('fishtank_music', Music.on ? '1' : '0'); Music.start(); };
$('volSl').oninput = e => { Music.vol = +e.target.value; localStorage.setItem('fishtank_vol', Music.vol); if (!Music.on){ Music.on = true; localStorage.setItem('fishtank_music', '1'); } Music.start(); };
// browsers allow audio only after the first click/tap
addEventListener('pointerdown', () => { if (Music.on) Music.start(); }, { once: true });
addEventListener('keydown', () => { if (Music.on) Music.start(); }, { once: true });
addEventListener('visibilitychange', () => { if (!Music.ctx) return; if (document.hidden) Music.ctx.suspend(); else if (Music.on) Music.ctx.resume(); });
Music.apply();

