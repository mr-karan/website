// tuner.js: the needle on the wireless follows the pointer and settles on whatever station it is nearest.

import { still } from 'site';

const glass = document.querySelector('.glass'), needle = glass.querySelector('.needle'), links = [...glass.querySelectorAll('a')], knobs = [...document.querySelectorAll('.knob')];
let at = 0.12, to = 0.12, v = 0, raf = 0, last = 0;

function swing(now) {
  const dt = last ? Math.min(0.04, (now - last) / 1000) : 0.016; last = now;
  if (still.matches) { at = to; v = 0; } else { v += ((to - at) * 190 - v * 17) * dt; at += v * dt; }
  needle.style.setProperty('--at', at.toFixed(4)); knobs.forEach((k) => k.style.setProperty('--turn', `${(at * 640).toFixed(1)}deg`));
  raf = Math.abs(to - at) + Math.abs(v) > 0.0006 ? requestAnimationFrame(swing) : 0; if (!raf) last = 0;
}
const tune = (x) => { to = Math.min(0.985, Math.max(0.015, x)); raf ||= requestAnimationFrame(swing); };
const middle = (a) => { const r = a.getBoundingClientRect(), g = glass.getBoundingClientRect(); return (r.left + r.width / 2 - g.left) / g.width; };

glass.addEventListener('pointermove', (e) => { const a = e.target.closest('a'), g = glass.getBoundingClientRect(); tune(a ? middle(a) : (e.clientX - g.left) / g.width); });
for (const a of links) a.addEventListener('focus', () => tune(middle(a)));
tune(0.34);
