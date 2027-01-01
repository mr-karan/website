// ink.js: one hour in, every colour on the site out.
//
// In 1931 Hiroshi Yoshida printed the same woodblocks in different inks for
// morning, dusk and night. This does the same: local colours are fixed, the
// hour decides the light, and the landscape, the SVG art and the page all
// read their inks from here.

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Mix in linear light so blues meet oranges without going grey.
const blend = (a, b, t) => a.map((v, i) => toSrgb(lerp(toLin(v), toLin(b[i]), t)));
const pale = (c, k) => { const y = 0.3 * toLin(c[0]) + 0.59 * toLin(c[1]) + 0.11 * toLin(c[2]); return blend(c, [0.62, 0.80, 1.28].map((v) => toSrgb(Math.min(1, y * v))), k); };
const wash = (c, light) => c.map((v, i) => clamp(toSrgb(toLin(v) * light[i])));
export const css = (c) => `rgb(${c.map((v) => Math.round(clamp(v) * 255)).join(' ')})`;

// ------------------------------------------------------------------ the hours
// sky runs from the top edge to the horizon. sun lights the lit faces, amb the rest.
const NIGHT = { sky: ['#070b26', '#0f1744', '#1d2b68', '#374785'], sun: [0.30, 0.38, 0.62], amb: [0.085, 0.12, 0.29], n: 1 };
const HOURS = [
  { h: 0, ...NIGHT },
  { h: 4.3, ...NIGHT },
  { h: 5.3, sky: ['#18205a', '#3f4384', '#9a7197', '#eba08b'], sun: [0.55, 0.46, 0.62], amb: [0.20, 0.22, 0.42], n: 0.75 },
  { h: 6.2, sky: ['#4a78b6', '#9fb4cf', '#f2c7a8', '#fba873'], sun: [1.02, 0.72, 0.58], amb: [0.50, 0.48, 0.68], n: 0.1 },
  { h: 7.6, sky: ['#2f75b8', '#74abd0', '#c6d9d8', '#f6e3c0'], sun: [1.06, 0.95, 0.80], amb: [0.80, 0.80, 0.94], n: 0 },
  { h: 12, sky: ['#1c5fab', '#4a90c8', '#9fcadd', '#e6ead9'], sun: [1.02, 1.0, 0.97], amb: [0.93, 0.95, 1.04], n: 0 },
  { h: 15.5, sky: ['#2465aa', '#679dc7', '#c4d3cd', '#f5e1b8'], sun: [1.06, 0.97, 0.85], amb: [0.84, 0.82, 0.95], n: 0 },
  { h: 17.3, sky: ['#375d9f', '#a08fae', '#f2b47f', '#fcd38c'], sun: [1.14, 0.84, 0.58], amb: [0.68, 0.60, 0.80], n: 0 },
  { h: 18.3, sky: ['#2c3a85', '#8c4e8f', '#ee6e5c', '#fdb65f'], sun: [0.96, 0.52, 0.46], amb: [0.36, 0.29, 0.56], n: 0.2 },
  { h: 19.0, sky: ['#161f58', '#3d367d', '#934c87', '#e67c62'], sun: [0.46, 0.33, 0.52], amb: [0.17, 0.165, 0.39], n: 0.74 },
  { h: 19.9, sky: ['#0b1136', '#1a2259', '#393a7d', '#75558a'], sun: [0.29, 0.33, 0.58], amb: [0.095, 0.125, 0.31], n: 1 },
  { h: 21.4, ...NIGHT },
  { h: 24, ...NIGHT },
].map((k) => ({ ...k, sky: k.sky.map(hex) }));

export function light(hour) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < HOURS.length - 2 && HOURS[i + 1].h <= h) i++;
  const a = HOURS[i], b = HOURS[i + 1], t = clamp((h - a.h) / (b.h - a.h));
  const day = clamp((h - 6) / 12.3), arc = Math.sin(((h - 6) / 12.3) * Math.PI), up = Math.max(0, arc) * (h > 6 && h < 18.3 ? 1 : 0);
  // The moon is up from 18:30 to 05:30 and lights from the left first, like the sun.
  const mh = h < 12 ? h + 24 : h, moon = clamp((mh - 18.6) / 10.8);
  const handover = h > 12 ? ease(18.5, 19.9, h) : 1 - ease(4.6, 6.0, h);
  return {
    h, up, moon, night: lerp(a.n, b.n, t),
    sky: a.sky.map((c, k) => blend(c, b.sky[k], t)),
    sun: mix(a.sun, b.sun, t), amb: mix(a.amb, b.amb, t),
    side: lerp(day, 0.18 + moon * 0.64, handover),
    sunAt: [lerp(0.06, 0.94, (h - 5.6) / 13.1), (h > 5 && h < 19.4) ? Math.sign(arc) * Math.abs(arc) ** 0.62 : -1],
    moonAt: [lerp(0.08, 0.92, moon), Math.sin(moon * Math.PI) * 0.94 - 0.04],
  };
}

// ------------------------------------------------------------------ the regions
// Each block takes: lit, mid, dark, second lit, second dark, third, key. The
// third ink is windows (lamp: true) or whatever grows there.
const LAMP = hex('#ffd27a');
const REGION = {
  city: {
    haze: [0.34, 0.12, 0], tint: '#f2dcc4', air: 0.10,
    far: ['#c9a58c', '#a88987', '#7b6a86', '#ffffff', '#ffffff', '#2a2448', '#2a2448'],
    mid: ['#ecc79a', '#c48b72', '#6d4e70', '#f8ebd6', '#a996b4', '#34294e', '#231d40'], midLamp: true,
    near: ['#cf8d5d', '#b87650', '#965a49', '#6d9c55', '#25594b', '#3a2638', '#14222e'],
  },
  ghats: {
    haze: [0.15, 0.04, 0], tint: '#d3e2d8', air: 0.30, rain: 1,
    far: ['#8fb46a', '#4d8b5d', '#1f564e', '#f7fbf8', '#cfe2e6', '#2c6a4c', '#0f2e30'],
    mid: ['#74b5a2', '#3b8a8a', '#1a5668', '#f1faf4', '#a4cfd0', '#3b7d4b', '#0d2a33'],
    near: ['#abc462', '#77a650', '#4b834a', '#66a356', '#1b5545', '#a5583a', '#10302c'],
  },
  desert: {
    haze: [0.20, 0.04, 0], tint: '#f9dda8', air: 0,
    far: ['#f3c57c', '#dc9857', '#a65d50', '#ffffff', '#ffffff', '#4a2638', '#3a1f33'], farLamp: true,
    mid: ['#f6c06b', '#e29a4c', '#ab5a3c', '#ffffff', '#ffffff', '#4a2638', '#43202c'],
    near: ['#f3bb66', '#e09c4d', '#c67d42', '#98a552', '#4b6440', '#a8674a', '#43202c'],
  },
  hills: {
    haze: [0.10, 0.10, 0], tint: '#dfe6ea', air: 0.05,
    far: ['#a7a6b8', '#6d7299', '#404877', '#fdf9f3', '#9db0d8', '#3c4c7a', '#1b214c'],
    mid: ['#88a85f', '#3c7457', '#143d3c', '#eee9cf', '#b8c2a6', '#143d3c', '#0a2225'],
    near: ['#b0bd5f', '#7d9d4e', '#557b45', '#437f56', '#123835', '#97938e', '#0b2426'],
  },
  // The projects, one metre a star. The third ink is forest below the tree line.
  range: {
    haze: [0.05, 0.10, 0], tint: '#dfe6ea', air: 0,
    far: ['#c2b3b4', '#7f7ba3', '#464a7c', '#fefaf4', '#97abd8', '#4f7f5c', '#1b1f4a'],
    mid: ['#88a85f', '#3c7457', '#143d3c', '#eee9cf', '#b8c2a6', '#143d3c', '#0a2225'],
    near: ['#b0bd5f', '#7d9d4e', '#557b45', '#437f56', '#123835', '#97938e', '#0b2426'],
  },
  ladakh: {
    haze: [0.06, 0.03, 0], tint: '#f3cda3', air: -0.22, stars: 1,
    far: ['#dda36a', '#b57358', '#664460', '#fbf6ee', '#8f9fcb', '#2a2448', '#281f46'],
    mid: ['#e6b074', '#c07c58', '#774656', '#fdf8f0', '#a9a3bc', '#3a2440', '#2a1a3a'], midLamp: true,
    near: ['#e8b67b', '#d59e67', '#bb8463', '#94995f', '#525c3d', '#8c6670', '#33203a'],
  },
};
export const REGIONS = Object.keys(REGION);

export function inkset(region, hour) {
  const R = REGION[region], l = light(hour), tint = hex(R.tint);
  // Thin mountain air deepens the sky; monsoon air greys it.
  const sky = l.sky.map((c, i) => {
    if (R.air < 0) return blend(c, wash(c, [0.42, 0.52, 0.72]), -R.air * (1 - i / 4) * 2.2);
    return blend(c, blend(l.sky[2], wash(hex('#cbd3d6'), l.amb), 0.6), R.air * (1 - i * 0.12));
  });
  const mist = blend(blend(sky[3], sky[2], 0.45), wash(tint, mix(l.sun, l.amb, 0.5)), 0.42);
  const inks = [];
  ['far', 'mid', 'near'].forEach((k, i) => {
    const [lit, mid, dark, lit2, dark2, third, key] = R[k].map(hex);
    const lamp = R[k + 'Lamp'] ? ease(0.25, 0.85, l.night) : 0;
    const fog = (c) => blend(pale(c, 0.58 * l.night), mist, R.haze[i] * (1 - 0.35 * l.night));
    const half = mix(l.sun, l.amb, 0.45);
    inks.push(fog(wash(lit, l.sun)), fog(wash(mid, half)), fog(wash(dark, l.amb)),
      fog(wash(lit2, l.sun)), fog(wash(dark2, l.amb)),
      mix(fog(wash(third, R[k + 'Lamp'] ? l.amb : half)), LAMP, lamp),
      fog(wash(key, mix(l.amb, [1, 1, 1], 0.25 * (1 - l.night)))), mist);
  });
  return {
    ...l, inks, sky, mist, rain: R.rain || 0, milky: R.stars || 0,
    cloud: [blend(wash(hex('#fffaf0'), mix(l.sun, [1, 1, 1], 0.3 * (1 - l.night))), sky[2], 0.45 * l.night), blend(sky[2], wash(hex('#efe8e6'), l.sun), 0.55 - 0.25 * l.night), blend(sky[1], wash(hex('#b9c3dc'), l.amb), 0.55), blend(sky[0], sky[1], 0.4)],
    disc: blend(hex('#fff6d8'), hex('#f4512f'), ease(0.42, 0.02, l.up)), moon: hex('#fbf3dc'),
    road: [wash(hex('#5f6076'), half2(l)), wash(hex('#43445c'), l.amb), wash(hex('#f3c14b'), mix(l.sun, l.amb, 0.3)), wash(hex('#f1ead8'), mix(l.sun, l.amb, 0.3))],
  };
}
const half2 = (l) => mix(l.sun, l.amb, 0.5);

// ------------------------------------------------------------------ inks for the drawn things
// Local colours of everything drawn in SVG. Tinted by the hour, then set as CSS
// custom properties, so <use> shadow trees inherit them.
const LOCAL = {
  navy: '#27406f', 'navy-lit': '#4a6ea6', 'navy-dark': '#16254a', clad: '#8b8e95', 'clad-dark': '#5d606b', tyre: '#2b2a35', rim: '#a9abb0',
  red: '#d8372a', 'red-dark': '#9d2130', yellow: '#f6bd2b', 'yellow-dark': '#d48a1c', green: '#1f8a5b', 'green-dark': '#0f5a47', blue: '#2a62b4', 'blue-dark': '#183f82', pink: '#e2487f',
  white: '#fbf5e6', bone: '#e9dcc2', stone: '#c9b9a2', grey: '#8f8a94', key: '#1c1b3a', wood: '#a5683e', 'wood-dark': '#6e3f2c', brick: '#b9583b',
  leaf: '#6fa052', 'leaf-lit': '#a3c25c', 'leaf-dark': '#245a49', trunk: '#4d3345', sand: '#e6ad62', 'sand-dark': '#b8753f', skin: '#8f5a3c', glass: '#7fa9bd', tin: '#a8b3b5', slate: '#6b7488',
};
const LOCALS = Object.entries(LOCAL).map(([k, v]) => [k, hex(v)]);

// The sheet everything is printed on, by day and by night. Never quite white: it takes a little of the hour.
const SHEET = { city: ['#f4ece4', '#181734'], ghats: ['#e9f0e6', '#0f2230'], desert: ['#f9eeda', '#231a33'], hills: ['#ebf0ec', '#11203a'], range: ['#ecefee', '#121d3a'], ladakh: ['#f3e9e4', '#1a1939'] };
export function sheet(region, hour) {
  const l = light(hour), [day, dark] = SHEET[region].map(hex);
  if (isNight(l.h)) return blend(dark, l.sky[1], 0.16 * (1 - ease(19.4, 21, l.h < 12 ? l.h + 24 : l.h)));
  const top = Math.max(...l.sun), warm = l.sun.map((v) => v / top);
  return wash(day, mix([1, 1, 1], warm, 0.13));
}
const isNight = (h) => h < 6 || h >= 18.75;

let current = null, lamplit = null;
export function inkPage(hour) {
  const l = light(hour), root = document.documentElement, s = root.style;
  s.setProperty('--paper', css(sheet(root.dataset.region || 'city', hour)));
  // Drawn things keep a floor of light so signs and labels stay legible at night.
  const lit = mix(l.sun, l.amb, 0.32).map((v) => Math.max(v, 0.16));
  for (const [k, c] of LOCALS) s.setProperty('--i-' + k, css(wash(c, lit)));
  // Anything marked .lit has a bulb over it, so it goes warm at night instead of dark.
  const bulb = mix(lit, [0.98, 0.80, 0.56], ease(0.25, 0.85, l.night));
  if (!lamplit) { lamplit = new CSSStyleSheet(); document.adoptedStyleSheets.push(lamplit); }
  lamplit.replaceSync(`.lit, .bar nav:popover-open{${LOCALS.map(([k, c]) => `--i-${k}:${css(wash(c, bulb))}`).join(';')}}`);
  l.sky.forEach((c, i) => s.setProperty('--sky-' + i, css(c)));
  s.setProperty('--i-lamp', css(blend(hex('#7fa9bd'), LAMP, ease(0.2, 0.8, l.night))));
  s.setProperty('--lamp', ease(0.25, 0.85, l.night).toFixed(3));
  s.setProperty('--day', clamp((l.h - 5.6) / 13.1).toFixed(4));
  const theme = isNight(l.h) ? 'night' : 'day';
  if (root.dataset.light !== theme) { root.dataset.light = theme; root.style.colorScheme = theme === 'day' ? 'light' : 'dark'; }
  current = hour;
  // The next page paints in these before any script has run. See base.html.
  try { sessionStorage.setItem('inks', JSON.stringify([root.dataset.region, theme, s.cssText])); } catch { /* private mode */ }
  return l;
}

// ------------------------------------------------------------------ what time is it on Karan's road
// Storage holds the hour someone chose, or 'live' once they have asked to go back to the clock.
const KEY = 'hour', stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export function bengaluruHour(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const v = (t) => Number(p.find((x) => x.type === t).value);
  return v('hour') + v('minute') / 60;
}
export const chosen = () => !Number.isNaN(parseFloat(stored()));
export function storeHour(h) {
  try { localStorage.setItem(KEY, h === 'live' ? h : h.toFixed(2)); } catch { /* private mode */ }
}
// Whoever prefers dark gets the evening until the real one catches up.
export function startHour() {
  const now = bengaluruHour();
  if (chosen()) return parseFloat(stored());
  return stored() !== 'live' && now >= 6 && now < 20.6 && matchMedia('(prefers-color-scheme: dark)').matches ? 20.6 : now;
}
export const currentHour = () => current;
export const clock = (h) => {
  const m = Math.round((((h % 24) + 24) % 24) * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const listeners = new Set();
export const onHour = (fn) => { listeners.add(fn); if (current !== null) fn(current); return () => listeners.delete(fn); };
export function setHour(h) {
  inkPage(h);
  for (const fn of listeners) fn(h);
}
export { clamp, lerp, ease, hex, blend };
