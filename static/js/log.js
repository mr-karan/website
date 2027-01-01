// log.js: the archive. Posts are milestones on one long road; the window shows the country each year was written in.

import { clamp, ease } from 'ink';
import { Way, make, follow } from 'way';
import { Sheet, still } from 'site';

const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const log = $('.log'), svg = $('.lane', log), list = $('.stops', log), years = $$('.year', log), LANDS = ['ladakh', 'hills', 'city', 'ghats', 'desert'];
const land = (i) => LANDS[i % LANDS.length], small = matchMedia('(max-width: 760px)');

const bend = (y) => { const k = ease(0, 420, y); return small.matches ? 34 + Math.sin(y / 260) * 9 * k : 214 + (Math.sin(y / 340 + 0.6) * 96 + Math.sin(y / 151) * 22) * k; };
const yearAt = (y) => { let i = years.length - 1; while (i > 0 && years[i].offsetTop > y) i--; return Math.max(i, 0); };
const way = new Way(svg, { bend, seed: 12, clear: 84, every: 96, land: (y) => land(yearAt(y)), sides: 1, size: () => (small.matches ? 0.62 : 1.16) });

function lay() {
  // Each thing stands clear of the road's widest swing along its own height.
  for (const el of $$('.stop, .year, .intro', list)) el.style.setProperty('--x', `${Math.max(...[0, 0.25, 0.5, 0.75, 1].map((k) => bend(el.offsetTop + el.offsetHeight * k))).toFixed(1)}px`);
  if (!way.lay(list.offsetWidth, log.offsetHeight + 60)) return;
  // Years are painted on the tar, so the car can drive over them.
  $('.stones', svg).replaceChildren(...years.map((el) => { const y = el.offsetTop + el.offsetHeight / 2; return make('text', { class: 'tar-year', transform: `translate(${bend(y).toFixed(1)} ${y}) scale(1 2.5)` }, el.textContent.trim()); }));
}
new ResizeObserver(lay).observe(log); lay();

const reach = () => clamp(innerHeight * 0.5 - log.getBoundingClientRect().top, 40, log.offsetHeight + 10);
let view = null, here = 0;
follow(reach, (y) => { here = y; way.drive(y); view?.touch(); }, still.matches);

// ------------------------------------------------------------------ out of the passenger window
const notes = years.map((el) => {
  const stops = $$('.stop', el.nextElementSibling), m = stops.reduce((sum, s) => sum + Number(s.dataset.m), 0);
  return `${stops.length} ${stops.length === 1 ? 'post' : 'posts'} in ${el.textContent.trim()}, ${(m / 1000).toFixed(1)} km`;
});

class View extends Sheet {
  constructor(el) { super(el, { cap: 1.1e6 }); this.pull = 1; this.note = $('.now', el); }
  measure() { this.el = this.el.matches('.glass') ? this.el : $('.glass', this.el); super.measure(); }
  fit(w, h) { return h / 860; }
  scene() {
    const i = yearAt(here), next = years[i + 1], turn = next ? ease(next.offsetTop - 260, next.offsetTop, here) : 0, a = land(i), b = turn > 0 ? land(i + 1) : null, note = notes[turn > 0.5 ? i + 1 : i];
    if (this.said !== note) { this.said = note; this.note.textContent = note; }
    return { a: this.press.has(a) ? a : 'ladakh', b: b && this.press.has(b) ? b : null, mix: turn, edge: 1.1 - turn * 1.24, x: here * 1.7, seed: 31 };
  }
}
if (years.length && matchMedia('(min-width: 1181px)').matches) {
  const v = view = new View($('.window'));
  v.open([land(0)]).then(async () => { for (const l of LANDS.slice(1)) if (v.press) await v.press.load(l).catch(() => {}); });
}
