// range.js: a mountain for every project, one metre a star.
//
// The peaks are raised here from the star counts in the list below the picture: a heightfield, a look
// along it, and the same six plates every other landscape is cut into. Then the press prints it.

import { clamp } from 'ink';
import { composition } from 'press';
import { Header, still } from 'site';

const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const W = 3072, TILT = 0.035, ROWS = 420, MOST = 40;

const VERT = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1., 0., 1.); }`;

const COMMON = `#version 300 es
precision highp float; precision highp sampler2D;
const float TOP = 4096.;
vec2 pk(float v){ v = clamp(v, 0., .99999)*255.; return vec2(floor(v)/255., fract(v)); }
float un(vec2 p){ return (floor(p.x*255.+.5) + p.y)/255.; }
float h21(ivec2 p){ uint n = uint(p.x)*374761393u + uint(p.y)*668265263u + 1442695041u; n = (n ^ (n>>13))*1274126177u; n ^= n>>16; return float(n & 0xffffu)/65536.; }
vec3 gn(vec2 p){
  vec2 i = floor(p), f = p-i; ivec2 k = ivec2(i);
  vec2 u = f*f*f*(f*(f*6.-15.)+10.), du = 30.*f*f*(f*(f-2.)+1.);
  float a = 6.2831853*h21(k), b = 6.2831853*h21(k+ivec2(1,0)), c = 6.2831853*h21(k+ivec2(0,1)), d = 6.2831853*h21(k+ivec2(1,1));
  vec2 ga = vec2(cos(a),sin(a)), gb = vec2(cos(b),sin(b)), gc = vec2(cos(c),sin(c)), gd = vec2(cos(d),sin(d));
  float va = dot(ga,f), vb = dot(gb,f-vec2(1,0)), vc = dot(gc,f-vec2(0,1)), vd = dot(gd,f-vec2(1,1)), q = va-vb-vc+vd;
  return 1.5*vec3(va + u.x*(vb-va) + u.y*(vc-va) + u.x*u.y*q, ga + u.x*(gb-ga) + u.y*(gc-ga) + u.x*u.y*(ga-gb-gc+gd) + du*(vec2(vb,vc)-va+u.yx*q));
}`;

// 1. Raise the ground. Ridges are dragged down the slopes of bigger ridges, which reads as erosion.
const RAISE = COMMON + `
uniform vec4 uP[${MOST}]; uniform int uN; uniform vec2 uSize; uniform float uDeep; out vec4 o;
float swiss(vec2 p, int octaves){
  float s = 0., a = 1., f = 1.; vec2 d = vec2(0.);
  for (int i=0;i<octaves;i++) { vec3 n = gn((p + .16*d)*f + float(i)*31.7); float w = i==0 ? a : a*clamp(s,0.,1.); s += w*(1.-abs(n.x)*1.25)*(i==0 ? 1. : .55); d -= w*n.yz*sign(n.x); a *= .46; f *= 2.; }
  return clamp((s-.4)/.95, 0., 1.);
}
void main(){
  vec2 w = vec2(gl_FragCoord.x/uSize.x*${W}., (gl_FragCoord.y-.5)/(uSize.y-1.)*uDeep);
  float h = 0.;
  for (int i=0;i<uN;i++) {
    vec4 P = uP[i]; vec2 d = w - P.xy; float q = length(d)/P.w;
    if (q > 1.) continue;
    // Everything is measured in the mountain's own size, so a hill is a small mountain and not a smooth one.
    float id = float(i)*5.31 + 2.7, turn = atan(d.x, -d.y); vec2 l = d/P.w;
    float ridge = swiss(l*1.7 + id, 6), rib = swiss(vec2(turn*1.9, -log(q+.06)*1.25) + id, 5), wob = gn(l*2.3 + id).x;
    float arete = abs(sin(turn*2. + id + wob*1.3));
    float t = q*(1. + .40*arete*smoothstep(.02,.35,q));
    float v = P.z*pow(max(0.,1.-t), 1.36);
    v *= mix(1., .46 + .52*ridge + .22*rib, smoothstep(.0,.26,q));
    float e = max(9.-abs(h-v),0.)/9.; h = max(h,v) + e*e*2.25;
  }
  h *= smoothstep(0., 26., w.y);
  o = vec4(pk(h/TOP), 0., 1.);
}`;

// 2. Look along it from the front, a little from above, and note how far away each speck of paper lands.
const LOOK = COMMON + `
uniform sampler2D uH; uniform float uTall, uDeep; uniform ivec2 uSize; out vec4 o;
void main(){
  int c = int(gl_FragCoord.x); float y = (gl_FragCoord.y)/uTall, was = 0.;
  for (int z=0; z<uSize.y; z++) {
    float s = un(texelFetch(uH, ivec2(c,z), 0).rg)*TOP + float(z)*uDeep*${(TILT / (ROWS - 1)).toFixed(8)};
    if (s >= y) { float t = z==0 || s<=was ? 0. : clamp((s-y)/(s-was),0.,1.); o = vec4(pk((float(z)-t)/512.), 1., 1.); return; }
    was = max(was, s);
  }
  o = vec4(0.,0.,0.,1.);
}`;

// 3. Carve the plates: light from the left and right, keyline where the ground falls away, snow and forest.
const CARVE = COMMON + `
uniform sampler2D uH, uZ; uniform vec2 uSize, uFull; uniform float uTall, uRow, uMetre, uDeep; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
float H(vec2 p){ p.y = clamp(p.y, 0., uSize.y-1.001); vec2 i = floor(p), f = p-i; ivec2 k = ivec2(i); int x1 = min(k.x+1, int(uSize.x)-1); k.x = clamp(k.x, 0, int(uSize.x)-1);
  float p0 = un(texelFetch(uH, k, 0).rg), p1 = un(texelFetch(uH, ivec2(x1,k.y), 0).rg), p2 = un(texelFetch(uH, k+ivec2(0,1), 0).rg), p3 = un(texelFetch(uH, ivec2(x1,k.y+1), 0).rg);
  return TOP*mix(mix(p0,p1,f.x), mix(p2,p3,f.x), f.y); }
float Z(ivec2 p){ vec4 t = texelFetch(uZ, clamp(p, ivec2(0), ivec2(uFull)-1), 0); return t.b > .5 ? un(t.rg)*512. : uSize.y + 26.; }
void main(){
  // Atlas rows run downward, the look runs upward from the foot.
  ivec2 p = ivec2(int(gl_FragCoord.x), int(uFull.y) - 1 - (int(gl_FragCoord.y) - int(uRow)));
  p.y = clamp(p.y, 0, int(uFull.y)-1);
  float z = Z(p), on = step(z, uSize.y);
  vec2 g = vec2(float(p.x), z); float q = ${W}./uSize.x, rz = uDeep/(uSize.y-1.);
  vec2 dx = vec2(3.2/q, 0.), dz = vec2(0., 3.2/rz);
  float h = H(g), l = H(g-dx), r = H(g+dx), n = H(g-dz), f = H(g+dz);
  vec3 N = normalize(vec3(-(r-l)/6.4, .86, (f-n)/6.4));
  vec3 A = vec3(.86, .42, -.27); // low, from the side, a little over the viewer's shoulder
  float L = clamp(-N.x*A.x + N.y*A.y - N.z*A.z, 0., 1.), R = clamp(N.x*A.x + N.y*A.y - N.z*A.z, 0., 1.);
  float ring = 0.; for (int i=0;i<8;i++) { float t = float(i)*.7854; ring += H(g + vec2(cos(t)*9./q, sin(t)*9./rz)); }
  float curv = (l+r+n+f+h)/5. - ring/8.;
  int st = int(max(1., uFull.x/1536.));
  float jump = max(abs(z - Z(p + ivec2(0,st))), abs(z - Z(p - ivec2(st,0)))*.7)*rz/1.7;
  // A step has to be a real drop to earn a line, more so near the foot, where slopes are seen edge-on.
  float need = mix(58., 9., smoothstep(700., 2100., (h + z*rz*${TILT.toFixed(3)})/uMetre));
  float key = max(clamp((jump-need)/26., 0., 1.), clamp((-curv - 2.2)/3., 0., 1.)*.8);
  float metres = (h + z*rz*${TILT.toFixed(3)})/uMetre, face = .5*(L+R); vec2 e = vec2(float(p.x)*q, metres);
  float brk = gn(e/vec2(170.,900.) + .37).x*.8 + gn(e/vec2(47.,420.) + 5.21).x*.6 + gn(e/vec2(13.,170.) + 9.63).x*.5;
  float snow = smoothstep(0., 230., metres - 1760. + 1300.*(face-.36) + 420.*brk + 14.*curv);
  float wood = smoothstep(0., 40., 470. + 460.*brk - metres + 16.*curv)*(1.-snow);
  a = vec4(on, L*on, R*on, key*on); b = vec4(snow*on, wood*on, 0., 1.);
}`;

function program(gl, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n'));
  return { p, at: (n) => gl.getUniformLocation(p, n) };
}

// peaks: [{x, z, top, wide}] in plate units; tall: height of the plate; metre: plate units in a metre.
function raise(press, name, peaks, tall, metre, near) {
  const gl = press.gl, wide = near.width, k = wide / W, high = Math.round(tall * k), nearH = near.height / 6, pad = 8, H = high + nearH + pad * 6;
  press.kit ??= { raise: program(gl, RAISE), look: program(gl, LOOK), carve: program(gl, CARVE) };
  const { kit } = press, tex = (w, h) => { gl.activeTexture(gl.TEXTURE0); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST); for (const f of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, f, gl.CLAMP_TO_EDGE); return t; };
  const into = (t, w, h) => { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, w, h); };
  const f = gl.createFramebuffer(), deep = Math.max(...peaks.map((p) => p.z + p.wide * 0.35)); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.drawBuffers([gl.COLOR_ATTACHMENT0]);

  const ground = tex(wide, ROWS); into(ground, wide, ROWS); gl.useProgram(kit.raise.p);
  gl.uniform4fv(kit.raise.at('uP'), peaks.slice(0, MOST).flatMap((p) => [p.x, p.z, p.top - p.z * TILT, p.wide]));
  gl.uniform1f(kit.raise.at('uDeep'), deep); gl.uniform1i(kit.raise.at('uN'), Math.min(MOST, peaks.length)); gl.uniform2f(kit.raise.at('uSize'), wide, ROWS); gl.drawArrays(gl.TRIANGLES, 0, 3);

  const far = tex(wide, high); into(far, wide, high); gl.useProgram(kit.look.p); gl.bindTexture(gl.TEXTURE_2D, ground);
  gl.uniform1f(kit.look.at('uDeep'), deep); gl.uniform1i(kit.look.at('uH'), 0); gl.uniform1f(kit.look.at('uTall'), k); gl.uniform2i(kit.look.at('uSize'), wide, ROWS); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f);

  press.adopt(name, near, high, (row) => {
    gl.useProgram(kit.carve.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ground); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, far); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(kit.carve.at('uH'), 0); gl.uniform1i(kit.carve.at('uZ'), 1); gl.uniform2f(kit.carve.at('uSize'), wide, ROWS); gl.uniform2f(kit.carve.at('uFull'), wide, high);
    gl.uniform1f(kit.carve.at('uDeep'), deep); gl.uniform1f(kit.carve.at('uTall'), k); gl.uniform1f(kit.carve.at('uRow'), row); gl.uniform1f(kit.carve.at('uMetre'), metre); gl.drawArrays(gl.TRIANGLES, 0, 3);
  });
  gl.deleteTexture(ground); gl.deleteTexture(far);
}

// ------------------------------------------------------------------ the page
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const begun = (s) => { const [m, y] = s.split(' '); return Number(y) * 12 + MONTHS.indexOf(m); };
const works = $$('[data-stars]').map((el) => ({ el, id: el.id, name: $('h3', el).textContent.trim(), m: Number(el.dataset.stars), when: begun(el.dataset.begun) })).filter((w) => w.m > 0).sort((a, b) => b.when - a.when);
const summit = Math.max(...works.map((w) => w.m));
const FOOT = 112; // units above the road where sea level is drawn, clear of the grass

class Range extends Header {
  constructor(el) {
    super(el);
    this.flags = Object.assign(document.createElement('div'), { className: 'flags' }); this.flags.setAttribute('aria-hidden', 'true');
    el.append(this.flags);
    for (const w of works) if (w.m >= 100) { w.flag = Object.assign(document.createElement('a'), { className: 'flag', href: `#${w.id}`, tabIndex: -1 }); w.flag.innerHTML = `<b></b> <span></span>`; $('b', w.flag).textContent = w.name; $('span', w.flag).textContent = `${w.m.toLocaleString('en-IN')} m`; this.flags.append(w.flag); }
  }
  fit(w, h) { return clamp((h / 900) ** 0.6 * (w / 1600) ** 0.4 * 0.92, 0.42, 1.1); }
  seat(tw, th) { const small = this.w < 640, wide = Math.min(this.w * (small ? 0.80 : 0.46), 640); return { x: this.w * (small ? 0.09 : 0.055), y: small ? 74 : 92, w: wide }; }

  // Everyone gets some room, the giants more, the newest first. That leaves the sky behind the title clear.
  survey() {
    const { w, scale: S } = this, base = this.at.roadTop - FOOT * S, small = w < 640, room = base - (small ? 150 : 128);
    this.px = Math.min(room, w * (small ? 0.98 : 0.40)) / summit; // CSS px in a metre
    const share = works.map((k) => 9 + (k.m * this.px) ** 0.72 * 1.9), all = share.reduce((a, b) => a + b, 0);
    let x = 0; const left = w * 0.02, span = w * 0.96;
    works.forEach((k, i) => { k.x = left + ((x + share[i] / 2) / all) * span; x += share[i]; k.y = base - k.m * this.px; });
    this.base = base; return W / w; // plate units in a CSS px
  }
  async raise() {
    if (!this.press) return;
    const u = this.survey(), px = this.px * u, tall = Math.ceil(summit * px + 40);
    const key = `${this.w}x${tall}`; if (key === this.raised) return this.plant(); this.raised = key;
    const near = await this.press.plate('hills-near');
    raise(this.press, 'range', works.map((k) => { const top = k.m * px, wide = 40 + top * 1.05; return { x: k.x * u, z: wide * 1.04 + 24, top, wide }; }), tall, px, near);
    this.press.atlas.get('range').own = { far: { h: tall, k: this.w / (W * this.scale), par: 0, up: FOOT, fade: 0.72, off: W / 2, mist: 0.6 }, mid: { h: 1, k: 1, par: 0, up: -400, fade: 2, off: 0, mist: 0 } };
    this.plant(); this.touch();
  }
  // Flags stand on the summits and fly to the right, so going from right to left each one only has to
  // clear the flags and poles it hangs over, and no pole ever crosses a name.
  plant() {
    const set = [], small = this.w < 640, shown = works.filter((k) => k.flag).sort((a, b) => b.m - a.m);
    shown.forEach((k, i) => { k.flag.hidden = small && i > 4; });
    for (const k of shown.filter((s) => !s.flag.hidden).sort((a, b) => b.x - a.x)) {
      const w = k.flag.offsetWidth, h = k.flag.offsetHeight, x = Math.min(k.x, this.w - w - 20);
      const over = set.filter((s) => x < s.x1 + 6 && x + w > s.x0 - 6).sort((a, b) => b.y1 - a.y1); let foot = k.y - 18;
      for (const s of over) if (foot > s.y0 - 6 && foot - h < s.y1 + 6) foot = s.y0 - 6;
      set.push({ x0: x, x1: x + w, y0: foot - h, y1: k.y }); // its own flag and its pole, down to the summit
      k.flag.style.cssText = `left:${x.toFixed(1)}px;top:${(foot - h).toFixed(1)}px;--pole:${(k.y - foot + h).toFixed(1)}px;--at:${(k.x - x).toFixed(1)}px`;
    }
    this.flags.classList.add('up');
  }
  measure() { super.measure(); clearTimeout(this.soon); if (this.raised) this.soon = setTimeout(() => this.raise(), 160); }
  async open() {
    await super.open([]); await this.raise();
    return this;
  }
  scene() { return { ...super.scene(), a: 'range' }; }
}

const range = new Range($('header.sheet')); range.first = false; range.open();

// Arriving at an entry from its flag.
addEventListener('hashchange', () => $(':target')?.focus?.());
