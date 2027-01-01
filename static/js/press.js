// press.js: pulls the landscape prints.
//
// /print/*.avif holds the blocks: six greyscale plates per strip (coverage, light
// from the left, light from the right, keyline, second ink, third ink), cut by
// scripts/cut_blocks.py. The plates are smooth fields, so thresholding them here
// gives hard, knife-cut edges at any size. No library, one draw call.

import { inkset, clamp, lerp, ease } from 'ink';

const W = 3072;
const STRIP = { // height in the atlas, drawn scale, parallax, where the strip's foot sits above the road
  far: { h: { city: 260, ghats: 420, desert: 260, hills: 470, ladakh: 470 }, k: 1.06, par: 0.16, up: 96, fade: 0.5 },
  mid: { h: { city: 300, ghats: 300, desert: 300, hills: 360, ladakh: 340 }, k: 1.06, par: 0.40, up: 58, fade: 0.62 },
  near: { h: { city: 200, ghats: 200, desert: 200, hills: 200, ladakh: 200 }, k: 1.0, par: 0.80, up: -6, fade: 0.8 },
};
const LAYERS = ['far', 'mid', 'near'];
const GUTTER = 8;

const VERT = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1., 0., 1.); }`;

// Greyscale stack of six plates -> two packed targets.
const PACK = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uS; uniform int uH, uY, uHalf; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(0, uY); int y = clamp(p.y, 0, uH-1);
  #define P(i) texelFetch(uS, ivec2(p.x, y + uH*(i)), 0).r
  a = vec4(P(0), P(1), P(2), P(3)); b = vec4(P(4), P(5), 0., 1.);
}`;

// Paper, woodgrain, baren marks. Tiles, made once.
const PAPER = `#version 300 es
precision highp float; out vec4 o;
float h(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float n(vec2 p, vec2 per){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  #define H(d) h(mod(i+d, per)+.5)
  return mix(mix(H(vec2(0,0)),H(vec2(1,0)),f.x), mix(H(vec2(0,1)),H(vec2(1,1)),f.x), f.y); }
float fbm(vec2 p, vec2 per){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*n(p,per); p*=2.; per*=2.; a*=.5; } return s; }
void main(){
  vec2 u = gl_FragCoord.xy/1024.;
  float fine = h(gl_FragCoord.xy*.731+3.1)*.55 + n(u*340., vec2(340.))*.45;
  float warp = n(u*vec2(2.,7.), vec2(2.,7.))*1.7 + n(u*vec2(4.,22.), vec2(4.,22.))*.55;
  float ring = .5+.5*sin(6.28318*(u.y*34. + warp));
  float pore = n(u*vec2(14., 420.), vec2(14.,420.));
  float wood = smoothstep(.15,.95, ring*.62 + pore*.5);
  float baren = fbm(u*vec2(7.,6.), vec2(7.,6.));
  vec2 q = u*vec2(46.,52.); q += 2.2*vec2(n(u*9.,vec2(9.)), n(u*9.+4.,vec2(9.)));
  float fib = smoothstep(.035,.0, abs(n(q,vec2(46.,52.))-.5)) * step(.62, n(u*17., vec2(17.)));
  o = vec4(fine, wood, baren, fib);
}`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler2D;
out vec4 o;
uniform vec2 uRes; uniform float uS, uX, uTime, uSide, uNight, uUp, uDpr, uGrain;
uniform sampler2D uA0, uA1, uB0, uB1, uCloud, uPaper, uTitle;
uniform vec3 uInk[48], uSky[4], uCl[4], uRoad[4], uDisc, uMoon, uPap;
uniform vec4 uRect[6];   // atlas row, height, drawn scale, parallax
uniform vec4 uPos[6];    // foot (px), x offset (texels), mist start, mist amount
uniform float uAtlas[2]; // atlas heights
uniform float uEdge;     // px where slot B's ground begins; >= width means never
uniform vec3 uSunAt, uMoonAt, uTh;  // px, px, radius
uniform vec2 uRoadY;     // top, bottom in px
uniform vec4 uLamp;      // headlight x, y (px), power, reach
uniform vec4 uPull;      // keyline, flat tone, mid tone, light
uniform vec4 uName;      // title rect in px: x, y, w, h
uniform vec3 uNameInk[3];
uniform vec4 uWx;        // rain, stars, clouds, cloud drift
uniform float uMis, uTwo, uFrame, uInset;

float acc; vec3 col;
void over(vec3 c, float a){ col += (1.-acc)*a*c; acc += (1.-acc)*a; }
float h1(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }

vec4 strip(sampler2D t0, sampler2D t1, vec4 r, vec4 pos, float ah, int b, vec2 px, vec4 pap, float w01){
  float k = r.z*uS, ty = r.y - (pos.x - px.y)/k;
  float u = ((px.x - uRes.x*.5)/uS + uX*r.w)/r.z + pos.y;
  float below = step(r.y, ty);
  vec2 sz = vec2(${W}., ah);
  vec2 uv = vec2(u, r.x + clamp(ty, .5, r.y-.5))/sz;
  float lod = clamp(log2(1./k), 0., 2.);
  vec4 a = textureLod(t0, uv, lod); vec2 c = textureLod(t1, uv, lod).rg;
  float kl = textureLod(t0, uv + vec2(uMis, uMis*.6)/sz, lod).a;
  float e = clamp(.5/k, .12, .5);
  float cov = smoothstep(.5-e, .5+e, a.r) * step(0., ty);
  float s = mix(a.g, a.b, uSide), q = mix(a.b, a.g, uSide);
  s += (pap.r-.5)*.05 + (pap.b-.5)*.07; q += (pap.b-.5)*.08;
  float w = clamp(fwidth(s)*.75, .006, .05);
  float t1_ = smoothstep(uTh.x-w, uTh.x+w, s), t2 = smoothstep(uTh.y-w, uTh.y+w, s), t0_ = smoothstep(uTh.z-.02, uTh.z+.02, q);
  t1_ *= uPull.z; t2 *= uPull.w;
  vec3 dk = uInk[b+2], md = uInk[b+1];
  vec3 v = mix(dk, mix(dk, md, .34), t0_);
  v = mix(v, md, t1_); v = mix(v, uInk[b], t2);
  float wh = smoothstep(.42,.58,c.r);
  v = mix(v, mix(uInk[b+4], uInk[b+3], mix(t1_, t2, .25)), wh);
  float th = smoothstep(.4,.6,c.g);
  vec3 tc = uInk[b+5]; v = mix(v, mix(tc*(.62+.66*s), tc, w01), th);
  float y = clamp(ty/r.y, 0., 1.4);
  float m = smoothstep(pos.z, 1.06, y)*pos.w; m = clamp(m + (pap.b-.5)*.10*step(.02,m), 0., 1.);
  float key = smoothstep(.22,.62,kl)*(1.-below)*(1.-m*.75);
  v = mix(v, uInk[b+7], m);
  float line = key*.86*uPull.x*(1.-th*w01);
  v = mix(v, uInk[b+6], mix(line/max(line, 1e-3), line, uPull.y));
  return vec4(v, cov*mix(line, 1., uPull.y));
}

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  acc = 0.; col = vec3(0.);
  vec2 sp = px/uDpr;
  vec4 pap = texture(uPaper, sp/760. + vec2(uFrame*.37, uFrame*.61)*uGrain);
  vec4 wd = texture(uPaper, vec2(sp.x/1900., sp.y/620.) + vec2(.13,.41));
  float rt = uRoadY.x, rb = uRoadY.y, S = uS;
  float torn = (texture(uPaper, vec2(px.x/S/900., .37)).b-.5)*34.*S;
  float slot = step(uEdge + torn + (px.y-rt)*.5, px.x);

  // ---- road and verge
  float ry = (px.y - rt)/(rb - rt);
  float inR = smoothstep(-.012,.012,ry);
  if (ry > -.05) {
    float p = mix(.93, 1.14, ry), xw = (px.x - uRes.x*.5)/(S*p) + uX;
    vec4 g = texture(uPaper, vec2(xw/620., ry*.9)), g2 = texture(uPaper, vec2(xw/2300., ry*.22+.3));
    vec3 tar = mix(uRoad[1], uRoad[0], clamp(.30 + .55*g2.b + .35*(g.r-.5) + .10*sin(ry*12.5+.8), 0., 1.));
    tar *= 1. - .16*smoothstep(.62,.7,g2.g)*step(.5,g2.b);
    float worn = smoothstep(.10,.34, g.b*.8 + g.r*.28);
    float el = smoothstep(.022,.012,abs(ry-.085)), er = smoothstep(.026,.016,abs(ry-.925));
    float ds = smoothstep(.024,.014,abs(ry-.50))*step(fract(xw/230.), .42);
    tar = mix(tar, uRoad[2], el*worn); tar = mix(tar, uRoad[3], max(er,ds)*worn);
    tar = mix(tar, uInk[22], .55*smoothstep(.03,.0,ry));
    // near verge, below the road
    float vg = smoothstep(1.,1.02,ry + (g.b-.5)*.05);
    vec3 n0 = mix(uInk[18], uInk[17], smoothstep(.42,.6,g.b+.12*g.r)), n1 = mix(uInk[42], uInk[41], smoothstep(.42,.6,g.b+.12*g.r));
    tar = mix(tar, mix(n0,n1,slot)*.82, vg);
    vec3 c = tar;
    if (uLamp.z > 0.) {
      vec2 d = (px - uLamp.xy)/S;
      vec2 q = (d - vec2(uLamp.w*.60, 66.))/vec2(uLamp.w*.52, 25.); float r = length(q) + (g.b-.5)*.24;
      c = mix(c, vec3(.92,.72,.40)*(.50 + 1.9*c.g), (smoothstep(1.03,.97,r)*.34 + smoothstep(.66,.60,r)*.32)*uLamp.z);
      c += vec3(.62,.07,.06)*smoothstep(1.,.2,length((d + vec2(292.,-62.))/vec2(74.,15.)))*uLamp.z*.6;
    }
    over(c, inR*uPull.y);
  }
  vec2 far = px;
  // ---- near, mid, far; each may be mid scene-change, so each has two slots
  if (acc < .99) {
    vec4 a = strip(uA0,uA1,uRect[2],uPos[2],uAtlas[0],16,px,pap,0.);
    if (uEdge < uRes.x+90.*S) { vec4 b = strip(uB0,uB1,uRect[5],uPos[5],uAtlas[1],40,px,pap,0.); a = mix(a,b,slot); }
    over(a.rgb, a.a);
  }
  vec4 mA = strip(uA0,uA1,uRect[1],uPos[1],uAtlas[0],8,px,pap,uNight); over(mA.rgb, mA.a);
  if (uTwo > 0.) { vec4 m = strip(uB0,uB1,uRect[4],uPos[4],uAtlas[1],32,px,pap,uNight); over(m.rgb, m.a); }
  vec4 fA = strip(uA0,uA1,uRect[0],uPos[0],uAtlas[0],0,px,pap,uNight); over(fA.rgb, fA.a);
  if (uTwo > 0.) { vec4 f = strip(uB0,uB1,uRect[3],uPos[3],uAtlas[1],24,px,pap,uNight); over(f.rgb, f.a); }

  // ---- the name, standing in the sky behind the hills
  if (uName.z > 0.) {
    vec2 q = (px - uName.xy)/uName.zw;
    if (q.x>0.&&q.y>0.&&q.x<1.&&q.y<1.) {
      vec4 t = texture(uTitle, q);
      float grainy = .90 + .10*smoothstep(.2,.6,wd.g);
      vec3 face = mix(uNameInk[0], uNameInk[1], smoothstep(.12,.86,q.y + (pap.b-.5)*.10));
      face = mix(uSky[2], face, grainy);
      float f = smoothstep(.4,.6,t.r), sh = smoothstep(.4,.6,t.g), hi = smoothstep(.4,.6,t.b);
      vec3 shc = mix(uNameInk[2], uSky[1], .12 + .20*step(.5, fract((px.x+px.y)/S/5.5)));
      face = mix(face, mix(uCl[0], face, .15), hi*uPull.w);
      over(mix(shc, face, f), max(f*smoothstep(.0,.7,uPull.y), sh*uPull.z));
    }
  }

  // ---- sky
  float hz = rt - ${STRIP.far.up}.*S, t = clamp(px.y/hz, 0., 1.);
  float tt = t + (wd.g-.5)*.030 + (wd.b-.5)*.05;
  vec3 sk = mix(uSky[0], uSky[1], smoothstep(0.,.42,tt));
  sk = mix(sk, uSky[2], smoothstep(.34,.78,tt)); sk = mix(sk, uSky[3], smoothstep(.70,1.02,tt));
  sk = mix(sk, uSky[0]*.78, smoothstep(.13,.0,tt)*.55);

  if (uNight > .05) {                                    // stars, and the river of them over Ladakh
    vec2 g = px/uDpr/9.; vec2 id = floor(g); float r = h1(id+7.);
    float band = exp(-pow((px.y/uRes.y - .30 + (px.x/uRes.x-.5)*.42 + (wd.b-.5)*.22)/.13, 2.))*uWx.y;
    float den = mix(.035,.20,band) + .02*uWx.y;
    vec2 c = (vec2(h1(id+1.3), h1(id+9.1))-.5)*.7; float sz = mix(.05,.16,pow(h1(id+3.7),5.));
    float st = step(1.-den, r)*smoothstep(sz+.05, sz, length(fract(g)-.5-c));
    float tw = .75+.25*sin(uTime*2.+r*90.);
    sk = mix(sk, sk+vec3(.20,.17,.24), band*(.35+.75*wd.b)*uNight*(1.-t));
    sk = mix(sk, vec3(1.,.96,.86), st*tw*smoothstep(.96,.5,t)*smoothstep(.35,.95,uNight));
  }
  // sun and moon, flat discs in a bokashi glow
  if (uSunAt.y < uRes.y*2.) {
    float d = length(px-uSunAt.xy)/uSunAt.z;
    float glow = exp(-max(d-1.,0.)*.62)*mix(.75,.30,uUp) + exp(-max(d-1.,0.)*.16)*.26*(1.-uUp);
    sk = mix(sk, mix(uDisc, vec3(1.,.90,.66), .45), clamp(glow,0.,.9)*(1.-uNight));
    sk = mix(sk, uDisc, smoothstep(1.02,.98,d + (pap.r-.5)*.03));
  }
  { float d = length(px-uMoonAt.xy)/uMoonAt.z; float on = smoothstep(.45,.9,uNight);
    sk += vec3(.30,.32,.42)*exp(-max(d-1.,0.)*.55)*.55*on;
    float crater = smoothstep(.42,.60,texture(uPaper,(px-uMoonAt.xy)/uMoonAt.z*.09+.5).b);
    sk = mix(sk, mix(uMoon, uMoon*vec3(.80,.82,.90), crater), smoothstep(1.03,.97,d)*on); }
  // clouds ride a strip of their own
  if (uWx.z > 0.) {
    float k = 1.02*S; vec2 uv = vec2(((px.x-uRes.x*.5)/S + uX*.05 + uWx.w)/1.02 + 900., 420. - (hz - 6.*S - px.y)/k);
    if (uv.y > 0. && uv.y < 420.) {
      vec4 c = textureLod(uCloud, uv/vec2(${W}.,420.), clamp(log2(1./k),0.,2.));
      float cv = smoothstep(.35,.65,c.r)*uWx.z, s = mix(c.g,c.b,uSide)+(pap.r-.5)*.04 - .10*uNight;
      vec3 v = mix(uCl[2], uCl[1], smoothstep(.43,.47,s)*uPull.z); v = mix(v, uCl[0], smoothstep(.60,.64,s)*uPull.w);
      v = mix(v, uCl[3], smoothstep(.3,.7,c.a)*.55*uPull.x);
      v = mix(v, sk, smoothstep(.55,1.,uv.y/420.)*.55 + uNight*.30);
      sk = mix(sk, v, cv*uPull.y);
    }
  }
  sk = mix(uPap, sk, .93+.07*smoothstep(.15,.65,wd.g));
  over(sk, 1.);

  // ---- Hiroshige rain: thin ruled lines at two angles
  if (uWx.x > 0.) {
    float r = 0.; vec2 q = px/uDpr;
    for (int i=0;i<2;i++) { float f = float(i), an = .20+.055*f; float x = q.x + q.y*an + f*37.; float id = floor(x/7.5);
      float y = q.y/ (170.+90.*h1(vec2(id,f))) - uTime*(2.6+1.2*h1(vec2(id,f+4.))) + h1(vec2(id,f+2.))*9.;
      r += smoothstep(.62,.30,abs(fract(x/7.5)-.5)*7.5)*step(.58, h1(vec2(id, floor(y)+f*11.)))*smoothstep(0.,.1,fract(y))*smoothstep(.72,.55,fract(y)); }
    vec3 rc = mix(uInk[6], uCl[0], .30+.45*uNight);
    col = mix(col, rc, clamp(r,0.,1.)*.42*uWx.x*uPull.x);
  }

  if (uLamp.z > 0.) {
    vec2 d = (px - uLamp.xy)/S; float x = d.x/uLamp.w;
    float w = 5. + d.x*.155, off = abs(d.y - d.x*.035 + (pap.b-.5)*9.);
    float beam = step(0., d.x)*(smoothstep(w+1.2, w-1.2, off)*.16 + smoothstep(w*.52+1.2, w*.52-1.2, off)*.13)*smoothstep(1.25, .15, x + (pap.r-.5)*.10);
    col += (col*.5 + vec3(.46,.36,.17))*beam*uLamp.z*uPull.y;
  }

  // ---- what the paper does to the ink
  float dens = 1. - .075*smoothstep(.45,.80,pap.b) - .05*pap.a - .06*(pap.r-.5);
  col = mix(uPap, col, clamp(dens + .10*uNight, 0., 1.));
  col += (pap.r-.5)*.035;
  float ink = 1.;
  if (uInset > 0.) {                                     // the block stops short of the sheet, unevenly
    vec4 e = texture(uPaper, sp/410. + .31); vec2 d = min(px, uRes - px);
    ink = smoothstep(uInset-.8, uInset+.8, min(min(d.x, d.y), (d.x + d.y)*.80) + ((e.b-.5)*4.6 + (pap.r-.5)*2.4)*uDpr);
    ink *= 1. - .5*smoothstep(.74,.80,e.g)*smoothstep(uInset+9.*uDpr, uInset, min(d.x, d.y));
  }
  o = vec4(clamp(col, 0., 1.)*ink, ink);
}`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(p));
  }
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

// One scale for the whole picture, biased so phones get more landscape, not a bigger car.
export const fit = (w, h) => (h / 900) ** 0.6 * (w / 1600) ** 0.4;
// How tall a region stands, in units, from the bottom of the sheet to its highest peak.
export const stature = (region) => 26 + 116 + STRIP.far.up + (STRIP.far.h[region] || 470) * STRIP.far.k;
export const composition = (w, h, S = fit(w, h)) => {
  const bottom = h - 26 * S, top = bottom - 116 * S;
  return { S, roadTop: top, roadBottom: bottom, horizon: top - STRIP.far.up * S };
};

export class Press {
  constructor(canvas, { half = false } = {}) {
    this.canvas = canvas; this.half = half; this.atlas = new Map(); this.loading = new Map();
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    if (!gl) throw new Error('no webgl2');
    this.main = compile(gl, VERT, FRAG);
    gl.bindVertexArray(gl.createVertexArray());
    this.paper = this.#makePaper();
    this.blank = this.#tex(1, 1, gl.RGBA8, gl.RGBA, new Uint8Array(4));
    this.title = null;
    this.frame = 0;
  }

  #tex(w, h, internal, format, data = null, wrap = false) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap === 'both' ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    return t;
  }

  #makePaper() {
    const gl = this.gl, { p } = compile(gl, VERT, PAPER), n = 1024;
    const t = this.#tex(n, n, gl.RGBA8, gl.RGBA, null, 'both'), f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, n, n); gl.useProgram(p); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.deleteProgram(p);
    gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }

  async plate(name) {
    const r = await fetch(`/print/${this.half ? 'half/' : ''}${name}.avif`);
    if (!r.ok) throw new Error(`block ${name}: ${r.status}`);
    return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  }

  // Pack a region's strips into one atlas so a slot costs two samplers.
  #pack(strips) {
    const gl = this.gl;
    this.packer ??= compile(gl, VERT, PACK);
    const w = strips[0].width, hs = strips.map((s) => s.height / 6), H = hs.reduce((a, h) => a + h + GUTTER * 2, 0);
    const t0 = this.#tex(w, H, gl.RGBA8, gl.RGBA, null, true), t1 = this.#tex(w, H, gl.RGBA8, gl.RGBA, null, true), f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t0, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, t1, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.useProgram(this.packer.p); gl.enable(gl.SCISSOR_TEST);
    let y = 0; const rows = [];
    strips.forEach((im, i) => {
      if ('carve' in im) {
        gl.viewport(0, 0, w, H); gl.scissor(0, y, w, hs[i] + GUTTER * 2);
        if (im.carve) im.carve(y + GUTTER); else { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        gl.useProgram(this.packer.p); rows.push(y + GUTTER); y += hs[i] + GUTTER * 2; return;
      }
      gl.activeTexture(gl.TEXTURE0); // before the upload: draw() leaves another unit active
      const src = this.#tex(im.width, im.height, gl.R8, gl.RED, null);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, im);
      gl.viewport(0, 0, w, H); gl.scissor(0, y, w, hs[i] + GUTTER * 2);
      gl.uniform1i(this.packer.u.uS, 0); gl.uniform1i(this.packer.u.uH, hs[i]); gl.uniform1i(this.packer.u.uY, y + GUTTER);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.deleteTexture(src); im.close();
      rows.push(y + GUTTER); y += hs[i] + GUTTER * 2;
    });
    gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f);
    for (const t of [t0, t1]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, 2); }
    const q = W / w;
    return { t0, t1, H: H * q, rows: rows.map((r) => r * q), q };
  }

  load(region) {
    if (!this.loading.has(region)) {
      this.loading.set(region, (async () => {
        const names = region === 'sky' ? ['sky-clouds'] : LAYERS.map((l) => `${region}-${l}`);
        this.atlas.set(region, this.#pack(await Promise.all(names.map((n) => this.plate(n)))));
      })());
    }
    return this.loading.get(region);
  }

  // A region whose far strip was carved here rather than cut in the workshop: see range.js.
  adopt(name, near, high, carve) {
    this.drop(name); this.atlas.set(name, this.#pack([{ width: near.width, height: high * 6, carve }, { width: near.width, height: 6, carve: null }, near]));
  }

  has(region) { return this.atlas.has(region); }
  drop(region) {
    const a = this.atlas.get(region);
    if (a) { this.gl.deleteTexture(a.t0); this.gl.deleteTexture(a.t1); this.atlas.delete(region); this.loading.delete(region); }
  }

  // Sign-painter lettering: face, extruded shade, and a highlight, one per channel.
  letter(text, font, px) {
    const c = document.createElement('canvas'), x = c.getContext('2d'), lines = text.split('\n');
    x.font = `${px}px ${font}`;
    const lh = px * 0.90, wide = Math.max(...lines.map((l) => x.measureText(l).width)), depth = px * 0.075;
    c.width = Math.ceil(wide + depth * 3 + px * 0.24); c.height = Math.ceil(lh * lines.length + px * 0.42);
    const put = (style, dx, dy) => { x.fillStyle = style; lines.forEach((l, i) => x.fillText(l, px * 0.10 + dx + i * px * 0.36, px * 0.86 + i * lh + dy)); };
    x.font = `${px}px ${font}`; x.globalCompositeOperation = 'lighter'; x.lineJoin = 'round';
    for (let i = depth; i >= px * 0.018; i -= 1) put('#0f0', i, i);
    put('#f00', 0, 0);
    // highlight: a thin inline on the upper-left of each stroke
    const m = document.createElement('canvas'); m.width = c.width; m.height = c.height; const y = m.getContext('2d');
    y.font = x.font; y.fillStyle = '#00f'; const at = (g, dx, dy) => lines.forEach((l, i) => g.fillText(l, px * 0.10 + dx + i * px * 0.36, px * 0.86 + i * lh + dy));
    at(y, px * 0.020, px * 0.020); y.globalCompositeOperation = 'destination-out'; at(y, px * 0.036, px * 0.036); y.globalCompositeOperation = 'destination-in'; at(y, -px * 0.012, -px * 0.012);
    x.drawImage(m, 0, 0);
    const gl = this.gl; if (this.title) gl.deleteTexture(this.title.t);
    const t = this.#tex(1, 1, gl.RGBA8, gl.RGBA, new Uint8Array(4));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.title = { t, w: c.width, h: c.height };
    return this.title;
  }

  // scene, all lengths in drawing-buffer pixels unless noted:
  //   a, b, mix, edge   region, next region, 0..1 through the change, where the new ground starts (0..1 of width)
  //   x, seed, scale    distance driven (units), shifts the blocks along, size of one unit
  //   hour, time        hour of day, seconds for clouds and rain
  //   pull              0..1 through the printing: sky, keyline, flat tone, mid tone, light
  //   title, car        {x, y, w} of the lettering, {x, y} of the headlight
  //   inset, paper      ragged margin in CSS px, paper colour [r, g, b]
  draw(sc) {
    const gl = this.gl, { p, u } = this.main, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, dpr = sc.dpr || 1;
    const A = this.atlas.get(sc.a), B = sc.b && sc.mix > 0 ? this.atlas.get(sc.b) : null;
    if (!A) return false;
    const m = B ? clamp(sc.mix) : 0, ia = inkset(sc.a, sc.hour), ib = B ? inkset(sc.b, sc.hour) : ia;
    const { S, roadTop, roadBottom, horizon } = composition(w, h, sc.scale);
    const f3 = (loc, list) => loc && gl.uniform3fv(loc, list.flat());
    const mx = (x, y) => x.map((v, i) => lerp(v, y[i], m));
    gl.viewport(0, 0, w, h); gl.useProgram(p);
    [A.t0, A.t1, (B || A).t0, (B || A).t1, this.atlas.get('sky')?.t0 || this.blank, this.paper, this.title?.t || this.blank].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    ['uA0', 'uA1', 'uB0', 'uB1', 'uCloud', 'uPaper', 'uTitle'].forEach((n, i) => u[n] && gl.uniform1i(u[n], i));

    const seed = sc.seed || 0, rect = [], pos = [];
    for (const [slot, region, at] of [[0, sc.a, A], [1, sc.b || sc.a, B || A]]) {
      LAYERS.forEach((l, i) => {
        const L = at.own?.[l] || STRIP[l], hh = at.own?.[l] ? L.h : L.h[region] ?? L.h.hills;
        // A set change: the old range sinks behind the hills as the new one rises.
        const span = i === 2 ? 0 : (hh * L.k + 60) * S;
        const away = slot === 0 ? ease(0.02, 0.55, m) : 1 - ease(0.45, 0.98, m);
        rect.push([at.rows[i], hh, L.k, L.par]);
        const off = L.off ?? ((seed * (977 + i * 613)) % W + W) % W;
        pos.push([roadTop - L.up * S + (B ? away * span : 0), off, L.fade, L.mist ?? [0.92, 0.80, 0.30][i]]);
      });
    }
    gl.uniform4fv(u.uRect, rect.flat()); gl.uniform4fv(u.uPos, pos.flat());
    gl.uniform1fv(u.uAtlas, [A.H, (B || A).H]);
    gl.uniform1f(u.uEdge, B ? sc.edge * w : w * 9); gl.uniform1f(u.uTwo, B ? 1 : 0);
    f3(u.uInk, [...ia.inks, ...ib.inks]);
    f3(u.uSky, ia.sky.map((c, i) => mx(c, ib.sky[i]))); f3(u.uCl, ia.cloud.map((c, i) => mx(c, ib.cloud[i]))); f3(u.uRoad, ia.road);
    f3(u.uDisc, [ia.disc]); f3(u.uMoon, [ia.moon]); f3(u.uPap, [sc.paper || [0.955, 0.935, 0.885]]);
    gl.uniform2f(u.uRes, w, h); gl.uniform1f(u.uS, S); gl.uniform1f(u.uX, sc.x || 0); gl.uniform1f(u.uTime, sc.time || 0);
    gl.uniform1f(u.uSide, ia.side); gl.uniform1f(u.uNight, ia.night); gl.uniform1f(u.uUp, ia.up); gl.uniform1f(u.uDpr, dpr);
    gl.uniform3f(u.uTh, lerp(0.40, 0.33, ia.up), lerp(0.64, 0.555, ia.up), 0.46);
    const R = Math.max(26, 44 * S);
    const sunY = ia.sunAt[1] < -0.9 ? h * 9 : horizon + 30 * S - ia.sunAt[1] * (horizon - R * 2.1);
    gl.uniform3f(u.uSunAt, ia.sunAt[0] * w, sunY, R * (1.12 - 0.22 * ia.up));
    gl.uniform3f(u.uMoonAt, ia.moonAt[0] * w, horizon + 30 * S - ia.moonAt[1] * (horizon - R * 2.1), R * 0.80);
    this.sun = ia.night > 0.6 ? { x: ia.moonAt[0] * w, y: horizon + 30 * S - ia.moonAt[1] * (horizon - R * 2.1), r: R } : { x: ia.sunAt[0] * w, y: sunY, r: R };
    gl.uniform2f(u.uRoadY, roadTop, roadBottom);
    gl.uniform4f(u.uLamp, sc.car ? sc.car.x : 0, sc.car ? sc.car.y : 0, sc.car ? ease(0.15, 0.8, ia.night) : 0, 470);
    const q = sc.pull ?? 1;
    gl.uniform4f(u.uPull, ease(0, 0.26, q), ease(0.24, 0.52, q), ease(0.48, 0.76, q), ease(0.72, 1, q));
    gl.uniform1f(u.uInset, (sc.inset || 0) * dpr);
    gl.uniform1f(u.uMis, lerp(0.9, 9, 1 - ease(0.1, 0.95, q)));
    if (sc.title && this.title) {
      const tw = sc.title.w, th = tw * this.title.h / this.title.w;
      gl.uniform4f(u.uName, sc.title.x, sc.title.y, tw, th);
      const n = ia.night;
      f3(u.uNameInk, [lerp3([1, 0.80, 0.26], [1, 0.93, 0.74], n), lerp3([0.93, 0.33, 0.16], [0.98, 0.70, 0.36], n), lerp3([0.10, 0.13, 0.33], [0.05, 0.06, 0.19], n)]);
    } else gl.uniform4f(u.uName, 0, 0, 0, 0);
    gl.uniform4f(u.uWx, lerp(ia.rain, ib.rain, m) * (sc.rain ?? 1), lerp(ia.milky, ib.milky, m), this.atlas.has('sky') ? (sc.clouds ?? 1) : 0, (sc.time || 0) * 5 + seed * 331);
    gl.uniform1f(u.uGrain, sc.boil ? 1 : 0); gl.uniform1f(u.uFrame, sc.boil ? Math.floor((sc.time || 0) * 5) % 64 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
}
const lerp3 = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
