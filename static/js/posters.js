// posters.js: one press, any number of posters. Each is pulled again when the light changes, and rolls by while you point at it.

import { onHour, currentHour, sheet } from 'ink';
import { Press } from 'press';
import { still } from 'site';

const posters = [...document.querySelectorAll('.poster')].map((el) => ({ el, canvas: el.querySelector('canvas'), region: el.dataset.region, seed: Number(el.dataset.seed) || 5, x: 0, v: 0 }));
const bench = document.createElement('canvas'); let press = null, raf = 0, last = 0;

function pull(p) {
  const w = p.el.clientWidth, h = p.el.clientHeight, d = Math.min(devicePixelRatio || 1, 2), W = Math.round(w * d), H = Math.round(h * d);
  if (!press?.has(p.region) || !w) return;
  if (bench.width !== W || bench.height !== H) { bench.width = W; bench.height = H; }
  if (p.canvas.width !== W || p.canvas.height !== H) { p.canvas.width = W; p.canvas.height = H; }
  const hour = currentHour();
  press.draw({ a: p.region, x: p.x, seed: p.seed, scale: (h / 760) * d, hour, time: p.t || 0, pull: 1, dpr: d, paper: sheet(p.region, hour), rain: 1 });
  p.canvas.getContext('2d').drawImage(bench, 0, 0);
}

const all = () => posters.forEach(pull);
function roll(now) {
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016; last = now; let busy = false;
  for (const p of posters) {
    p.v += ((p.on ? 170 : 0) - p.v) * (1 - Math.exp(-dt * 4));
    if (p.v > 0.6) { p.x += p.v * dt; p.t = (p.t || 0) + dt; pull(p); busy = true; }
  }
  raf = busy || posters.some((p) => p.on) ? requestAnimationFrame(roll) : 0; if (!raf) last = 0;
}

if (posters.length) {
  try {
    press = new Press(bench, { half: true }); bench.addEventListener('webglcontextlost', () => { press = null; });
    await Promise.all([...new Set(posters.map((p) => p.region)), 'sky'].map((r) => press.load(r)));
    let due = 0; onHour(() => { due ||= requestAnimationFrame(() => { due = 0; all(); }); });
    new ResizeObserver(all).observe(posters[0].el);
    if (!still.matches) for (const p of posters) for (const [type, on] of [['pointerenter', true], ['pointerleave', false]]) p.el.addEventListener(type, () => { p.on = on; raf ||= requestAnimationFrame(roll); });
  } catch { press = null; }
}
