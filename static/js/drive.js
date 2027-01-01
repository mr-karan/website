// drive.js: the home page. Scrolling drives a Jimny from Bengaluru to Leh.

import { clamp, lerp, ease } from 'ink';
import { Sheet, Jimny, horn, still, CAR } from 'site';

const $ = (s, el = document) => el.querySelector(s), root = document.documentElement;
const drive = $('.drive'), stage = $('.stage', drive), scene = $('.scene', stage), verge = $('.verge', stage), near = $('.near', stage), hello = $('.hello', scene);

// Where each country begins, in units along the verge. Places carry their own --at in home.html.
const ROUTE = [['city', 0], ['ghats', 2630], ['desert', 5310], ['hills', 7990], ['ladakh', 10670]], END = 12200;
const PLANE = 0.93, CLOSE = 1.42, GEAR = 1.45; // how fast the verge and the foreground go by, and travel per px of scroll

class Drive extends Sheet {
  constructor(el) {
    super(el, { cap: 2.6e6 });
    this.seed = 5; this.x = this.goal(); this.speed = 0; this.gas = 0; this.lead = this.x > 60 || root.classList.contains('arrived') ? 1 : 0;
    this.first = !sessionStorage.getItem('seen'); try { sessionStorage.setItem('seen', '1'); } catch { /* private mode */ }
    if (this.x > 200) this.pull = 1;
    this.jimny = new Jimny($('.jimny', scene));
  }
  goal() { return clamp(((scrollY - drive.offsetTop) * GEAR) / (PLANE * (this.scale || 1)), 0, END); }

  measure() {
    super.measure();
    const S = this.scale, s = stage.style;
    s.setProperty('--S', S.toFixed(4)); s.setProperty('--v', (S * PLANE).toFixed(4)); s.setProperty('--n', (S * CLOSE).toFixed(4)); s.setProperty('--road', `${(this.at.roadTop - 3 * S).toFixed(1)}px`);
    drive.style.setProperty('--far', `${Math.round((END * PLANE * S) / GEAR + this.h)}px`);
    if (this.press) this.#name();
  }

  async open() {
    await Promise.all([super.open(['city']), document.fonts.load('100px Shrikhand')]);
    if (!this.press) return this;
    this.#name(); this.touch();
    // The rest of the country is five times the size of the first stretch. It is sent for once the car moves, the nearest stretch first.
    if (this.x < 100) await new Promise((go) => addEventListener('scroll', go, { once: true, passive: true }));
    const rest = [...ROUTE], off = ([, from]) => Math.abs(from + 1340 - this.goal());
    while (rest.length && this.press) { rest.sort((a, b) => off(a) - off(b)); await this.press.load(rest.shift()[0]).catch(() => {}); this.touch(); }
    // Then the photographs. Left lazy, they would wait until the car was in front of them.
    for (const i of verge.querySelectorAll('img')) i.loading = 'eager';
    this.touch();
    return this;
  }

  #name() {
    if (!document.fonts.check('100px Shrikhand')) return;
    const tall = this.w / this.h < 0.82, key = tall ? 'Karan\nSharma' : 'Karan Sharma';
    if (this.lettered !== key) { this.press.letter(key, 'Shrikhand', 340); this.lettered = key; }
    const { w, h } = this.press.title, wide = Math.min(this.w * (tall ? 0.88 : 0.66), ((this.at.horizon - 300 * this.scale) * 0.86 * w) / h);
    this.title = { x: tall ? (this.w - wide) / 2 : this.w * 0.055, y: tall ? 96 : 84 + this.h * 0.02, w: wide, h: (wide * h) / w };
    hello.style.setProperty('--under', `${Math.round(this.title.y + this.title.h)}px`); hello.style.setProperty('--left', `${Math.round(this.title.x + wide * 0.03)}px`);
    root.classList.add('lettered');
  }

  // The picture has gone. Pull over beside whatever was being passed.
  lost() {
    const here = [...verge.querySelectorAll('.place')].filter((p) => Number(p.style.getPropertyValue('--at')) < this.x + 200).pop();
    root.classList.remove('driving');
    if (this.ready && this.x > 60) here?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  step(dt) {
    if (this.gas) scrollBy(0, this.gas * dt * 1150);
    const was = this.x, to = this.goal();
    this.x = Math.abs(to - this.x) < 0.2 ? to : this.x + (to - this.x) * (1 - Math.exp(-dt * 6.5));
    const v = dt ? (this.x - was) / dt : 0, push = v - this.speed; this.speed = lerp(this.speed, v, 1 - Math.exp(-dt * 9));
    this.lean = lerp(this.lean || 0, clamp(push / 900, -1.4, 1.4), 1 - Math.exp(-dt * 8));
    if (this.pull > 0.42 && this.lead < 1) { this.lead = clamp(this.lead + dt / 1.9); this.dirty = true; }
    const moving = Math.abs(v) > 0.4 || this.lead < 1;
    if (moving) this.dirty = true;
    return moving || Math.abs(this.lean) > 0.01;
  }

  scene() {
    const S = this.scale, w = this.w, x = this.x, k = S * PLANE;
    // Which country, and if a border is on screen, how far through it we are.
    let i = ROUTE.length - 1; while (i > 0 && ROUTE[i][1] - x > (w * 0.62) / k) i--;
    const border = i > 0 ? 0.5 + ((ROUTE[i][1] - x) * k) / w : -1, mix = border > -0.12 ? clamp((1.12 - border) / 1.24) : 1;
    let a = ROUTE[mix < 1 && i > 0 ? i - 1 : i][0], b = mix < 1 && i > 0 ? ROUTE[i][0] : null;
    if (!this.press.has(a)) { a = b && this.press.has(b) ? b : this.shown || 'city'; b = null; } else if (b && !this.press.has(b)) b = null;
    this.shown = a; this.wet = a === 'ghats' || b === 'ghats';

    verge.style.transform = `translate3d(${(-x * k).toFixed(2)}px, 0, 0)`;
    if (near) near.style.transform = `translate3d(${(-x * S * CLOSE).toFixed(2)}px, 0, 0)`;
    const off = clamp(x / 460); hello.style.opacity = 1 - off * 1.6; hello.style.visibility = off > 0.62 ? 'hidden' : ''; stage.style.setProperty('--gone', clamp((x - 700) / 260).toFixed(3));

    const roll = 1 - (1 - this.lead) ** 3, parked = w < 700 ? w * 0.06 : w * 0.10, left = lerp(-CAR * S - 40, parked, roll) + ease(0, 900, x) * (w * 0.5 - parked - CAR * S * 0.62);
    const driven = left - (this.wasLeft ?? left) + (x - (this.wasX ?? x)) * S; this.wasLeft = left; this.wasX = x;
    const car = this.jimny.place(left, this.at.roadTop + 42 * S, S, driven, this.lean);
    // The name goes down behind the hills like the sun does.
    const sunk = clamp(x / 1150), title = this.title && sunk < 1 ? { ...this.title, x: this.title.x - x * S * 0.12, y: this.title.y + sunk ** 1.5 * this.h * 0.72 } : null;
    return { a, b, mix, edge: border, x, car, title };
  }
}

// Reduced motion and very short windows get the same places as a plain page.
if (!still.matches && innerHeight >= 470) {
  root.classList.add('driving');
  const d = new Drive(stage); d.open().then(() => { if (!d.press) root.classList.remove('driving'); });
  addEventListener('scroll', () => d.touch(), { passive: true });

  // Tabbing to a sign drives to it.
  verge.addEventListener('focusin', (e) => {
    const p = e.target.closest('.place'); if (!d.press || !p || !e.target.matches(':focus-visible')) return;
    const at = Number(p.style.getPropertyValue('--at')) + Number(p.style.getPropertyValue('--w')) / 2;
    scrollTo({ top: drive.offsetTop + (clamp(at, 0, END) * PLANE * d.scale) / GEAR, behavior: 'smooth' });
  });

  const typing = (e) => e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select');
  addEventListener('keydown', (e) => {
    if (!d.press || typing(e)) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { d.gas = e.key === 'ArrowRight' ? 1 : -1; d.touch(); e.preventDefault(); }
    if (e.key.toLowerCase() === 'h' && !e.repeat) horn();
  });
  addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow')) d.gas = 0; }); addEventListener('blur', () => { d.gas = 0; });

  // On real paper the places stand down a plain page. Afterwards the car is where it was.
  let from = 0;
  addEventListener('beforeprint', () => { from = scrollY; root.classList.remove('driving'); });
  addEventListener('afterprint', () => { if (d.press) { root.classList.add('driving'); scrollTo({ top: from, behavior: 'instant' }); } });
} else {
  const s = new Sheet(scene), jimny = new Jimny($('.jimny', scene));
  s.scene = () => ({ a: 'city', inset: s.w < 640 ? 7 : 13, car: jimny.place(s.w * 0.12, s.at.roadTop + 42 * s.scale, s.scale) });
  s.open(['city']);
}
