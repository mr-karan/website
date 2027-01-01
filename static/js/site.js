// site.js: what every page shares. The hour, the sheet at the top, and a few courtesies.

import { setHour, startHour, chosen, storeHour, bengaluruHour, onHour, currentHour, clock, clamp, lerp, ease, sheet as paperAt } from 'ink';
import { Press, composition, fit, stature } from 'press';

const root = document.documentElement, $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const still = matchMedia('(prefers-reduced-motion: reduce)');
export const region = root.dataset.region;
const wrap = (h) => ((h % 24) + 24) % 24;

// ------------------------------------------------------------------ the hour
// Follows the clock in Bengaluru until someone moves the sun.
let gliding = 0;
export function glideTo(target, ms = 1400) {
  cancelAnimationFrame(gliding);
  const from = currentHour(), by = wrap(target - from + 12) - 12, t0 = performance.now();
  if (still.matches || Math.abs(by) < 0.02) return setHour(wrap(target));
  const step = (t) => {
    const k = ease(0, 1, (t - t0) / ms);
    setHour(wrap(from + by * k));
    if (k < 1) gliding = requestAnimationFrame(step);
  };
  gliding = requestAnimationFrame(step);
}
export function moveSun(h) { cancelAnimationFrame(gliding); storeHour(wrap(h)); setHour(wrap(h)); }
export const nightfall = () => { const h = root.dataset.light === 'night' ? 9.2 : 20.4; storeHour(h); glideTo(h, 2600); };

setHour(startHour());
setInterval(() => { if (!chosen() && !document.hidden) setHour(startHour()); }, 60_000);

const dial = $('.dial');
if (dial) {
  const input = $('input', dial), disc = $('.disc', dial), now = $('.now', dial), label = $('b', now);
  input.addEventListener('input', () => moveSun(Number(input.value)));
  now.addEventListener('click', () => { storeHour('live'); glideTo(bengaluruHour()); });
  onHour((h) => {
    input.value = h; input.setAttribute('aria-valuetext', clock(h)); label.textContent = clock(h);
    dial.classList.toggle('moved', chosen() || Math.abs(wrap(h - bengaluruHour() + 12) - 12) > 0.05);
    disc.setAttribute('transform', `translate(${(10 + (h / 24) * 140).toFixed(2)} ${(22 - 16 * Math.cos(((h - 12) / 12) * Math.PI)).toFixed(2)})`);
  });
}

// ------------------------------------------------------------------ a horn, two notes, slightly out of tune
let audio;
export function horn(long = false) {
  audio ??= new AudioContext(); audio.resume();
  const t = audio.currentTime, out = audio.createGain(), body = audio.createBiquadFilter(), d = long ? 1.1 : 0.34;
  body.type = 'bandpass'; body.frequency.value = 900; body.Q.value = 0.6;
  out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.16, t + 0.02); out.gain.setValueAtTime(0.16, t + d - 0.06); out.gain.linearRampToValueAtTime(0, t + d);
  body.connect(out).connect(audio.destination);
  for (const f of [392, 493.9, 396.2]) { const o = audio.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(body); o.start(t); o.stop(t + d); }
}

// ------------------------------------------------------------------ the Jimny: placed in CSS pixels, geometry from art/jimny.html
export const CAR = 300; // units long
export class Jimny {
  constructor(el) { this.el = el; this.spin = 0; this.turned = 0; }
  // left edge and ground line in CSS px, S in CSS px per unit, driven in px since last time
  place(left, ground, S, driven = 0, sway = 0) {
    const k = (CAR * S) / 660, s = this.el.style;
    this.spin += driven / (55 * k);
    s.width = `${660 * k}px`;
    s.transform = `translate3d(${left.toFixed(2)}px, ${(ground - 318 * k).toFixed(2)}px, 0)`;
    s.setProperty('--turn', `${this.spin.toFixed(3)}rad`);
    s.setProperty('--sway', sway.toFixed(3));
    return { x: left + 620 * k, y: ground - 141 * k };
  }
}

// ------------------------------------------------------------------ one sheet, one press
// Without WebGL, or once it is taken away (phones do that to tabs left in the background), the whole page goes over to stills.
const sheets = [];
function lose() {
  for (const s of sheets) { s.jimny?.el.removeAttribute('style'); if (s.press) { s.press = null; s.lost?.(); } }
  root.classList.remove('pressed', 'lettered'); root.classList.add('no-press');
}

// Keeps a canvas filled with a print. Subclass it to say what is on the canvas.
export class Sheet {
  constructor(el, { cap = 2.3e6 } = {}) {
    sheets.push(this);
    this.el = el; this.canvas = $('canvas.print', el); this.cap = cap; this.t = 0; this.pull = still.matches ? 1 : 0; this.quality = 1; this.slow = 0;
    this.seed = Number(el.dataset.seed) || 7; this.visible = true; this.last = 0; this.pulled = 0;
  }

  async open(regions) {
    this.measure();
    try { this.press = new Press(this.canvas, { half: this.scale * this.dpr < 0.8 }); } catch { lose(); return this; }
    this.canvas.addEventListener('webglcontextlost', lose);
    new ResizeObserver(() => { this.measure(); this.touch(); }).observe(this.el);
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.touch(); }, { rootMargin: '80px' }).observe(this.el);
    document.addEventListener('visibilitychange', () => this.touch());
    onHour(() => this.touch());
    this.#dragSun();
    try { await Promise.all([...regions.map((r) => this.press.load(r)), this.press.load('sky')]); } catch { lose(); return this; }
    if (!this.press) return this;
    root.classList.add('pressed');
    this.ready = true; this.touch();
    return this;
  }

  // Overridden by pages that compose differently.
  measure() {
    const w = this.el.clientWidth, h = this.el.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = w; this.h = h; this.scale = this.fit(w, h);
    this.dpr = dpr * Math.min(1, Math.sqrt(this.cap / (w * h * dpr * dpr))) * this.quality;
    const W = Math.round(w * this.dpr), H = Math.round(h * this.dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.at = composition(w, h, this.scale);
  }
  fit(w, h) { return fit(w, h); }
  scene() { return { a: region }; }

  touch() { this.dirty = true; this.raf ||= requestAnimationFrame((t) => this.#frame(t)); }

  #frame(t) {
    this.raf = 0;
    if (!this.ready || !this.press || document.hidden || !this.visible) { this.last = 0; return; }
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0;
    if (this.pull < 1) { this.pull = clamp(this.pull + dt / this.pullFor); this.dirty = true; }
    const busy = this.step?.(dt, t) || this.pull < 1;
    // Nothing but weather moving: fifteen frames a second is plenty, thirty for rain.
    const due = this.dirty || busy || dt > (this.wet ? 0.030 : 0.062);
    if (due) {
      if (!still.matches) this.t += dt;
      this.last = t; this.dirty = false;
      const s = this.scene(), D = this.dpr, at = (o) => o && { ...o, x: o.x * D, y: o.y * D, w: (o.w || 0) * D };
      this.press.draw({ seed: this.seed, hour: currentHour(), time: this.t, pull: this.pull, dpr: D, paper: paperAt(s.a, currentHour()), ...s, scale: this.scale * D, title: at(s.title), car: at(s.car) });
      if (busy) this.#watch(dt);
    }
    if (!still.matches || busy) this.raf = requestAnimationFrame((n) => this.#frame(n));
  }

  // If the machine cannot keep up while driving, print a little coarser rather than drop frames.
  #watch(dt) {
    if (dt <= 0 || dt > 0.09) return; // a hiccup, not a trend
    this.slow = lerp(this.slow, dt > 0.0235 ? 1 : 0, 0.022);
    if (this.slow > 0.8 && this.quality > 0.7) { this.quality *= 0.85; this.slow = 0; this.measure(); }
  }

  get pullFor() { return this.first ? 2.1 : 0.9; }

  // The sun in the picture is the same control as the dial.
  #dragSun() {
    const c = this.canvas, near = (e) => {
      const s = this.press?.sun, b = c.getBoundingClientRect();
      return s && Math.hypot(e.clientX - b.left - s.x / this.dpr, e.clientY - b.top - s.y / this.dpr) < Math.max(34, (s.r / this.dpr) * 1.7);
    };
    let grab = null;
    this.el.addEventListener('pointermove', (e) => {
      if (grab) {
        const by = ((e.clientX - grab.x) / this.w) * (grab.moon ? 12.86 : 14.89);
        moveSun(grab.h + by);
      } else if (e.pointerType === 'mouse') c.classList.toggle('near-sun', near(e));
    });
    c.addEventListener('pointerdown', (e) => {
      if (!near(e)) return;
      e.preventDefault(); c.setPointerCapture(e.pointerId); c.classList.add('grabbing');
      grab = { x: e.clientX, h: currentHour(), moon: root.dataset.light === 'night' };
    });
    const drop = () => { grab = null; c.classList.remove('grabbing'); };
    c.addEventListener('pointerup', drop); c.addEventListener('pointercancel', drop);
    c.addEventListener('touchstart', (e) => { const p = e.touches[0]; if (near(p)) e.preventDefault(); }, { passive: false });
  }
}

// ------------------------------------------------------------------ the sheet at the top of an inside page
export class Header extends Sheet {
  constructor(el) {
    super(el);
    this.words = $('.lettering', el); this.paint = this.words?.querySelector('[data-paint]');
    this.jimny = $('.jimny', el) && new Jimny($('.jimny', el)); this.wet = region === 'ghats';
    this.x = 0; this.lead = still.matches || root.classList.contains('arrived') ? 1 : 0;
    addEventListener('scroll', () => this.touch(), { passive: true });
  }
  // Hills start where the words stop.
  fit(w, h) {
    const box = this.words?.firstElementChild?.getBoundingClientRect(), top = this.el.getBoundingClientRect().top;
    const clear = box && !this.paint ? box.bottom - top + 14 : h * 0.34;
    return clamp((h - clear) / (stature(region) * 0.90), 0.32, Math.max(0.62, fit(w, h) * 1.15));
  }
  measure() {
    super.measure();
    this.inset = this.w < 640 ? 7 : 13;
    if (this.paint && this.press) this.#paintTitle();
  }
  async open(regions) {
    await Promise.all([super.open(regions), document.fonts.load('100px Shrikhand')]);
    if (this.paint && this.press) { this.#paintTitle(); this.touch(); }
    return this;
  }
  // Short titles are painted into the picture, standing behind the hills.
  #paintTitle() {
    if (!document.fonts.check('100px Shrikhand')) return;
    // A long title breaks in two on a narrow sheet, at the space nearest its middle.
    const small = this.w < 640, text = this.paint.dataset.paint || this.paint.textContent, gaps = [...text.matchAll(/ /g)].map((m) => m.index);
    const cut = small && text.length > 10 && gaps.length ? gaps.reduce((a, b) => (Math.abs(b - text.length / 2) < Math.abs(a - text.length / 2) ? b : a)) : -1;
    if (!this.lettered || this.cut !== cut) { this.cut = cut; this.lettered = this.press.letter(cut < 0 ? text : `${text.slice(0, cut)}\n${text.slice(cut + 1)}`, 'Shrikhand', cut < 0 ? 340 : 240); }
    this.title = this.seat(this.lettered.w, this.lettered.h);
    root.classList.add('lettered');
  }
  // Where the title stands, given its proportions.
  seat(tw, th) {
    const small = this.w < 640, bar = small ? 70 : 84, range = (stature(region) - 238) * this.scale, peaks = this.at.horizon - range, foot = peaks + range * 0.38;
    const tall = clamp((foot - bar) * 1.12, 70, this.h * 0.46), wide = Math.min(this.w * 0.86, (tall * tw) / th), high = (wide * th) / tw;
    // Hills may stand in front of the lower half, never more, or a short word would be lost behind one summit.
    const y = Math.min(foot - high * (this.cut >= 0 ? 1.12 : 0.90), peaks - high * 0.5);
    return { x: small ? (this.w - wide) / 2 : this.w * 0.07, y: Math.max(bar, y), w: wide };
  }
  step(dt) {
    if (still.matches || this.pull < 0.45) return false;
    const was = this.lead; this.lead = clamp(this.lead + dt / 1.7);
    this.dirty = true;
    return was < 1;
  }
  scene() {
    const S = this.scale, y = still.matches ? 0 : clamp(scrollY, 0, this.h * 1.2), roll = 1 - (1 - this.lead) ** 3;
    const parked = this.w * (this.w < 640 ? 0.08 : 0.11), left = lerp(-CAR * S - 30, parked, roll) + y * 0.55, x = roll * 260 + (y * 1.15) / S;
    const driven = left - (this.wasLeft ?? left) + (x - this.x) * S; this.wasLeft = left; this.x = x;
    const lamp = this.jimny?.place(left, this.at.roadTop + 42 * S, S, driven, (1 - roll) * 0.9);
    return { a: region, x, inset: this.inset, title: this.title, car: lamp };
  }
}

const header = $('header.sheet');
if (header && !('own' in header.dataset)) {
  const first = !sessionStorage.getItem('seen'); try { sessionStorage.setItem('seen', '1'); } catch { /* private mode */ }
  const h = new Header(header); h.first = first; h.open([region]);
}

// ------------------------------------------------------------------ small courtesies
for (const b of $$('[data-horn]')) b.addEventListener('click', () => { horn(b.dataset.horn === 'long'); b.classList.remove('honk'); void b.offsetWidth; b.classList.add('honk'); });
for (const b of $$('[data-dipper]')) b.addEventListener('click', nightfall);

for (const pre of $$('.prose pre')) {
  const b = Object.assign(document.createElement('button'), { className: 'copy', type: 'button', textContent: 'Copy' });
  b.addEventListener('click', async () => {
    await navigator.clipboard.writeText($('code', pre)?.innerText ?? pre.innerText);
    b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600);
  });
  const box = document.createElement('div'); box.className = 'block'; pre.replaceWith(box); box.append(pre, b);
}

const thumbs = $$('a.lightbox-thumbnail');
if (thumbs.length) {
  const d = document.createElement('dialog'); d.className = 'lightbox'; d.innerHTML = '<img alt=""><button type="button" aria-label="Close">Close</button>';
  document.body.append(d); d.addEventListener('click', (e) => { if (e.target !== $('img', d)) d.close(); });
  for (const a of thumbs) a.addEventListener('click', (e) => { e.preventDefault(); const i = $('img', d); i.src = a.href; i.alt = $('img', a)?.alt || ''; d.showModal(); });
}
