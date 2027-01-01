// road.js: the road beside a post. It is as long as the post, one word to the metre, and the Jimny keeps your place on it.

import { Way, make, seedOf, follow } from 'way';
import { still, region } from 'site';

const $ = (s, el = document) => el.querySelector(s);
const ride = $('.ride'), prose = $('.prose', ride), side = $('.roadside', ride), svg = $('.lane', side), wide = matchMedia('(min-width: 1181px)');
const words = (el) => (el.textContent.trim().match(/\S+/g) || []).length;
const all = words(prose), total = Number(ride.dataset.words) || all; // the count in the margin leaves out code; the stones agree with it
const heads = new Set(prose.querySelectorAll(':scope > h2, :scope > h1')), phase = seedOf(location.pathname);

// Two slow bends out of step never repeat, so no two posts share a road.
const bend = (y) => side.clientWidth * 0.47 + Math.sin(y / 233 + phase) * 44 * Math.min(1, Math.max(0, y) / 260) + Math.sin(y / 97 + phase * 1.7) * 13;
const way = new Way(svg, { bend, seed: phase, land: () => region });
const head = () => prose.offsetTop - side.offsetTop; // the road starts at the foot of the print, a little above the words

function lay() {
  if (!way.lay(side.clientWidth, side.offsetHeight + 24)) return; // the last stretch runs under the truck
  const top = side.getBoundingClientRect().top; let gone = 0;
  // Milestones count down to the end, as real ones do.
  $('.stones', svg).replaceChildren(...[...prose.children].flatMap((el) => {
    const left = total * (1 - gone / all); gone += words(el);
    if (!heads.has(el)) return [];
    const y = el.getBoundingClientRect().top - top + 14, far = left >= 995, g = make('g', { transform: `translate(${Math.min(way.w - 42, bend(y) + 38).toFixed(1)} ${(y - 26).toFixed(1)})` });
    g.append(make('ellipse', { cx: 22, cy: 56, rx: 30, ry: 5, class: 'shadow' }), make('use', { href: '#r-stone', width: 46, height: 57.5 }), make('text', { x: 22, y: 41, class: 'num' }, far ? (left / 1000).toFixed(1) : String(Math.round(left / 10) * 10)), make('text', { x: 22, y: 51, class: 'unit' }, far ? 'km' : 'm'));
    return [g];
  }));
}

if (all > 120) {
  // On a narrow window the road is a strip along the bottom instead.
  const strip = document.createElement('div'); strip.className = 'strip'; strip.setAttribute('aria-hidden', 'true');
  strip.append($('.sheet .jimny svg').cloneNode(true)); document.body.append(strip);

  const box = () => prose.getBoundingClientRect(), lead = () => (wide.matches ? head() : 0);
  const wake = follow(() => { const b = box(), l = lead(); return Math.min(b.height + l + 20, Math.max(34, innerHeight * 0.44 - b.top + l)); }, (y) => {
    if (wide.matches) return way.drive(y);
    const b = box(); strip.style.setProperty('--p', Math.min(1, Math.max(0, y / b.height)).toFixed(4));
    strip.classList.toggle('up', b.top < innerHeight * 0.3 && b.bottom > innerHeight * 0.4);
  }, still.matches);
  new ResizeObserver(() => { lay(); wake(); }).observe(ride); lay();
} else side.remove();
