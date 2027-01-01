// way.js: draws a winding road down a page, with things growing beside it, and drives a Jimny along it.

const NS = 'http://www.w3.org/2000/svg';
export const make = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; };

const GROWS = { city: ['canopy', 'house', 'canopy', 'shrub', 'cow'], ghats: ['palm', 'canopy', 'palm', 'house', 'palm'], desert: ['shrub', 'rock', 'shrub', 'cow', 'rock'], hills: ['fir', 'fir', 'house', 'fir', 'rock'], ladakh: ['rock', 'chorten', 'rock', 'shrub', 'rock'] };
const SIZE = { canopy: [54, 51], palm: [46, 58], fir: [32, 52], shrub: [38, 29], rock: [40, 26], chorten: [34, 55], house: [48, 39], cow: [36, 26] };

export const seedOf = (text) => { let n = 0; for (const c of text) n = (n * 31 + c.charCodeAt(0)) % 997; return n; };

export class Way {
  // bend(y) gives the middle of the road; clear is how far things keep from it
  constructor(svg, { bend, seed = 1, clear = 42, every = 74, land = () => 'city', sides = 2, size = () => 1 }) { Object.assign(this, { svg, bend, seed, clear, every, land, sides, size, h: 0 }); }

  lay(w, h) {
    if (!w || (h === this.h && w === this.w)) return false;
    this.w = w; this.h = h;
    const { svg, bend } = this, $ = (s) => svg.querySelector(s);
    svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    let d = `M${bend(-23).toFixed(1)} -23`; for (let y = 0; y <= h; y += 24) d += `L${bend(y).toFixed(1)} ${y}`;
    $('.way').replaceChildren(...['verge', 'kerb', 'tar', 'line'].map((c) => make('path', { class: c, d })));

    let r = this.seed + 1; const rand = () => (r = (r * 16807 + 11) % 2147483647) / 2147483647, grown = [];
    for (let y = 70; y < h - 90; y += this.every * (1 + rand() * 1.6)) {
      const kinds = GROWS[this.land(y)], kind = kinds[Math.floor(rand() * kinds.length)], k = 0.82 + rand() * 0.42, [tw, th] = SIZE[kind].map((v) => v * k), at = bend(y);
      const left = this.sides === 1 || rand() < 0.5 ? at - this.clear - tw - rand() * (this.sides === 1 ? at - this.clear - tw : 16) : at + this.clear + rand() * 16;
      if (left < -14 || left + tw > w + 6) continue;
      grown.push(make('use', { href: `#r-${kind}`, x: left.toFixed(1), y: (y - th).toFixed(1), width: tw.toFixed(1), height: th.toFixed(1) }));
    }
    $('.scenery').replaceChildren(...grown);
    return true;
  }

  drive(y) {
    const { bend } = this, lean = (bend(y + 4) - bend(y - 4)) / 8;
    this.svg.querySelector('.above').setAttribute('transform', `translate(${bend(y).toFixed(2)} ${y.toFixed(2)}) rotate(${(-Math.atan(lean) * 57.3).toFixed(2)}) scale(${this.size()})`);
  }
}

// Eases a position after the scroll, by time rather than by frame.
export function follow(goal, move, instant = false) {
  let at = null, raf = 0, last = 0;
  const step = (now) => {
    raf = 0; const dt = last ? (now - last) / 1000 : 0.016, to = goal(); last = now;
    at = at === null || instant ? to : at + (to - at) * (1 - Math.exp(-dt * 9)); move(at);
    if (Math.abs(to - at) > 0.3) raf = requestAnimationFrame(step); else last = 0;
  };
  const wake = () => { raf ||= requestAnimationFrame(step); };
  addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake); wake();
  return wake;
}
