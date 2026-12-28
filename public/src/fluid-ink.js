/**
 * fluid-ink.js — background ink that exists only while the pointer moves.
 *
 * Design contract (the whole point of this module):
 *   - Idle: the canvas is fully transparent and the render loop is stopped.
 *     The grid wash underneath is pixel-identical to having no ink at all.
 *   - Moving: a WebGL2 stable-fluids simulation (velocity + dye fields,
 *     plus a glyph mask the ink condenses into — "VANE" by default — so
 *     the trail gathers into fluid lettering, can be smeared apart by
 *     sweeping through it, then re-forms while activity continues.
 *     vorticity confinement, pressure projection) lays down ink in the
 *     current theme colour family. The dye is stored premultiplied with
 *     its own density in alpha, and the display pass outputs real alpha,
 *     so the grid stays visible through the ink instead of being painted
 *     over by an opaque background.
 *   - Stopped: dissipation ramps up, the canvas fades out on a fixed
 *     timeline, the dye field is cleared and the loop halts. Returning to
 *     the plain grid is guaranteed by the timeline, not left to however
 *     long the simulation happens to take to settle.
 *
 * Written from the published stable-fluids algorithm (Jos Stam, "Stable
 * Fluids", SIGGRAPH 1999) for this codebase; no third-party shader code.
 * Everything degrades to "no ink, grid only" when WebGL2 float render
 * targets, linear float filtering, or motion preferences say no.
 */

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in test/fluid-ink.test.mjs)
// ---------------------------------------------------------------------------

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHsl([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToRgb([h, s, l]) {
  const hue = ((h % 1) + 1) % 1;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(hue + 1 / 3), f(hue), f(hue - 1 / 3)];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Ink colours derived from the theme brand colour: the brand itself plus
 * two analogous neighbours and one lighter accent. Saturation/lightness
 * are clamped into the band that reads as ink on the light paper wash —
 * too pale and the trail vanishes, too dark and it looks like dirt.
 */
export function deriveInkPalette(brandHex, { dark = false } = {}) {
  const rgb = hexToRgb(brandHex) || [0.57, 0.38, 0.78];
  const [h, s, l] = rgbToHsl(rgb);
  if (dark) {
    const sat = clamp(s, 0.48, 0.76);
    const light = clamp(l, 0.54, 0.68);
    return [
      hslToRgb([h, sat, light]),
      hslToRgb([h + 0.045, sat, clamp(light + 0.05, 0.56, 0.74)]),
      hslToRgb([h - 0.045, clamp(sat + 0.05, 0.52, 0.82), clamp(light - 0.04, 0.5, 0.68)]),
      hslToRgb([h + 0.09, clamp(sat - 0.06, 0.42, 0.72), clamp(light + 0.07, 0.58, 0.76)]),
    ];
  }
  const sat = clamp(s, 0.38, 0.62);
  const light = clamp(l, 0.38, 0.52);
  return [
    hslToRgb([h, sat, light]),
    hslToRgb([h + 0.045, sat, clamp(light + 0.04, 0.38, 0.55)]),
    hslToRgb([h - 0.045, clamp(sat + 0.04, 0.42, 0.74), clamp(light - 0.04, 0.36, 0.56)]),
    hslToRgb([h + 0.09, clamp(sat - 0.1, 0.32, 0.66), clamp(light + 0.06, 0.42, 0.57)]),
  ];
}

/**
 * Idle timeline, measured from the last pointer input. This is what
 * guarantees the return to the plain grid:
 *   0–1.8s   ink drifts and thins at the base dissipation rate
 *   1.8–4.2s dissipation ramps up so residue cannot linger
 *   4.2–5.4s canvas opacity fades to zero (hides any last wisps)
 *   ≥5.4s    caller clears the dye field and stops the loop
 */
export const IDLE_CLEAR_MS = 5400;
export function idleFade(elapsedMs) {
  if (elapsedMs <= 1800) return { dissipation: 0.65, opacity: 1, clear: false };
  if (elapsedMs <= 4200) {
    const t = (elapsedMs - 1800) / 2400;
    return { dissipation: 0.65 + t * 1.7, opacity: 1, clear: false };
  }
  if (elapsedMs < IDLE_CLEAR_MS) {
    const t = (elapsedMs - 4200) / (IDLE_CLEAR_MS - 4200);
    return { dissipation: 2.35, opacity: 1 - t, clear: false };
  }
  return { dissipation: 2.35, opacity: 0, clear: true };
}

/**
 * Glyph mask layout: the word spans most of the width, centred a little
 * above middle where the stage sits. Pure so tests can pin the geometry.
 */
export function glyphLayout(width, height, text = 'VANE') {
  const word = String(text || 'VANE').slice(0, 8) || 'VANE';
  const targetWidth = width * (width < 560 ? 0.86 : 0.68);
  // 0.72em average advance for heavy grotesque caps, plus letter-spacing.
  const fontPx = Math.min(targetWidth / (word.length * 0.78), height * 0.34);
  return { word, fontPx, cx: width / 2, cy: height * 0.44, letterSpacingPx: fontPx * 0.06 };
}

/**
 * Editorial stacked layout (e.g. ["VA", "NE"]) constrained strictly inside
 * the provided stage box (normalised 0..1 coordinates) so desktop side panels
 * never clip the ink lettering. Pure so tests can pin the geometry.
 */
export function stackedGlyphLayout(width, height, lines = ['VA', 'NE'], box = null) {
  const cleanLines = (Array.isArray(lines) && lines.length ? lines : ['VA', 'NE'])
    .map((l) => String(l || '').trim())
    .filter(Boolean)
    .slice(0, 4);
  const bx = clamp(Number(box?.left ?? 0), 0, 0.9);
  const by = clamp(Number(box?.top ?? 0.06), 0, 0.85);
  const bw = clamp(Number(box?.width ?? 1), 0.16, 1 - bx);
  const bh = clamp(Number(box?.height ?? 0.84), 0.2, 1 - by);
  const boxW = width * bw;
  const boxH = height * bh;
  const maxChars = Math.max(1, ...cleanLines.map((l) => l.length));
  const byWidth = (boxW * 0.78) / (maxChars * 0.79);
  const byHeight = (boxH * 0.72) / (cleanLines.length * 0.92);
  const fontPx = Math.max(18, Math.min(byWidth, byHeight));
  const lineHeight = fontPx * 0.88;
  const cx = (bx + bw * 0.5) * width;
  const cy = (by + bh * 0.5) * height;
  return {
    lines: cleanLines,
    fontPx,
    lineHeight,
    cx,
    cy,
    letterSpacingPx: fontPx * 0.08,
  };
}

// ---------------------------------------------------------------------------
// Shaders (GLSL ES 3.0)
// ---------------------------------------------------------------------------

const VERT = `#version 300 es
layout(location=0) in vec2 aPos;
uniform vec2 uTexel;
out vec2 vUv; out vec2 vL; out vec2 vR; out vec2 vT; out vec2 vB;
void main(){
  vUv = aPos * 0.5 + 0.5;
  vL = vUv - vec2(uTexel.x, 0.0);
  vR = vUv + vec2(uTexel.x, 0.0);
  vT = vUv + vec2(0.0, uTexel.y);
  vB = vUv - vec2(0.0, uTexel.y);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 o;
`;

const FRAG = {
  splat: HEAD + `
uniform sampler2D uTarget; uniform float uAspect; uniform float uRadius;
uniform vec3 uColor; uniform float uDensity; uniform vec2 uPoint;
void main(){
  vec2 p = vUv - uPoint; p.x *= uAspect;
  float g = exp(-dot(p, p) / uRadius);
  vec4 base = texture(uTarget, vUv);
  o = vec4(base.rgb + g * uColor, base.a + g * uDensity);
}`,
  advect: HEAD + `
uniform sampler2D uVelocity; uniform sampler2D uSource;
uniform vec2 uSimTexel; uniform float uDt; uniform float uDissipation;
void main(){
  vec2 coord = vUv - uDt * texture(uVelocity, vUv).xy * uSimTexel;
  o = texture(uSource, coord) / (1.0 + uDissipation * uDt);
}`,
  divergence: HEAD + `
uniform sampler2D uVelocity;
void main(){
  float l = texture(uVelocity, vL).x;
  float r = texture(uVelocity, vR).x;
  float t = texture(uVelocity, vT).y;
  float b = texture(uVelocity, vB).y;
  vec2 c = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) l = -c.x;
  if (vR.x > 1.0) r = -c.x;
  if (vT.y > 1.0) t = -c.y;
  if (vB.y < 0.0) b = -c.y;
  o = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`,
  curl: HEAD + `
uniform sampler2D uVelocity;
void main(){
  float l = texture(uVelocity, vL).y;
  float r = texture(uVelocity, vR).y;
  float t = texture(uVelocity, vT).x;
  float b = texture(uVelocity, vB).x;
  o = vec4(0.5 * (r - l - t + b), 0.0, 0.0, 1.0);
}`,
  vorticity: HEAD + `
uniform sampler2D uVelocity; uniform sampler2D uCurl;
uniform float uCurlAmt; uniform float uDt;
void main(){
  float l = texture(uCurl, vL).x;
  float r = texture(uCurl, vR).x;
  float t = texture(uCurl, vT).x;
  float b = texture(uCurl, vB).x;
  float c = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(t) - abs(b), abs(r) - abs(l));
  force /= length(force) + 0.0001;
  force *= uCurlAmt * c;
  force.y *= -1.0;
  vec2 vel = texture(uVelocity, vUv).xy + force * uDt;
  o = vec4(clamp(vel, -1000.0, 1000.0), 0.0, 1.0);
}`,
  pressure: HEAD + `
uniform sampler2D uPressure; uniform sampler2D uDivergence;
void main(){
  float l = texture(uPressure, vL).x;
  float r = texture(uPressure, vR).x;
  float t = texture(uPressure, vT).x;
  float b = texture(uPressure, vB).x;
  o = vec4((l + r + b + t - texture(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: HEAD + `
uniform sampler2D uPressure; uniform sampler2D uVelocity;
void main(){
  float l = texture(uPressure, vL).x;
  float r = texture(uPressure, vR).x;
  float t = texture(uPressure, vT).x;
  float b = texture(uPressure, vB).x;
  o = vec4(texture(uVelocity, vUv).xy - vec2(r - l, t - b), 0.0, 1.0);
}`,
  scale: HEAD + `
uniform sampler2D uTexture; uniform float uValue;
void main(){ o = uValue * texture(uTexture, vUv); }`,
  prefilter: HEAD + `
uniform sampler2D uTexture; uniform float uThreshold;
void main(){
  vec4 c = texture(uTexture, vUv);
  float bright = max(c.r, max(c.g, c.b));
  float soft = clamp(bright - uThreshold, 0.0, 1.0);
  o = vec4(c.rgb * soft, c.a * soft);
}`,
  blur: HEAD + `
uniform sampler2D uTexture; uniform vec2 uDir;
void main(){
  vec4 sum = texture(uTexture, vUv) * 0.227;
  sum += (texture(uTexture, vUv + uDir * 1.385) + texture(uTexture, vUv - uDir * 1.385)) * 0.316;
  sum += (texture(uTexture, vUv + uDir * 3.231) + texture(uTexture, vUv - uDir * 3.231)) * 0.070;
  o = sum;
}`,
  // Glyph condensation: dye inside the letter mask is pulled toward the
  // brand ink at a fixed density; dye outside is thinned faster. Advection
  // runs before this, so edges stay fluid and a sweep through the word
  // smears it apart before it re-condenses.
  glyph: HEAD + `
uniform sampler2D uDye; uniform sampler2D uMask;
uniform vec3 uColor; uniform float uRate; uniform float uOutsideFade;
void main(){
  vec4 dye = texture(uDye, vUv);
  float m = texture(uMask, vUv).r;
  float targetDensity = 1.18;
  dye.rgb = mix(dye.rgb, uColor * targetDensity, m * uRate);
  dye.a = mix(dye.a, targetDensity, m * uRate);
  dye *= 1.0 - (1.0 - m) * uOutsideFade;
  o = dye;
}`,
  // Display: un-premultiply the dye, shade it like wet ink (density
  // gradient as a pseudo-normal, pointer as the light), and emit real
  // alpha so the grid wash underneath shows through the ink.
  display: HEAD + `
uniform sampler2D uDye; uniform sampler2D uBloom;
uniform vec2 uLight; uniform float uAspect; uniform float uOpacity;
uniform float uBloomAmt;
void main(){
  vec4 dye = texture(uDye, vUv);
  float density = dye.a;
  if (density < 0.003) { o = vec4(0.0); return; }
  vec3 color = dye.rgb / max(density, 0.001);
  float alpha = smoothstep(0.05, 1.1, density) * 0.72 * uOpacity;
  float dl = texture(uDye, vL).a;
  float dr = texture(uDye, vR).a;
  float dt2 = texture(uDye, vT).a;
  float db = texture(uDye, vB).a;
  vec3 normal = normalize(vec3((dl - dr) * 2.4, (db - dt2) * 2.4, 1.0));
  vec2 toLight = uLight - vUv; toLight.x *= uAspect;
  vec3 lightDir = normalize(vec3(toLight, 0.85));
  float spec = pow(max(dot(normal, lightDir), 0.0), 28.0);
  float rim = smoothstep(0.05, 0.35, density) * (1.0 - smoothstep(0.35, 1.1, density));
  color *= 1.0 - rim * 0.14;
  color = mix(color, vec3(1.0), spec * 0.1 * smoothstep(0.1, 0.8, density));
  vec3 bloom = texture(uBloom, vUv).rgb * uBloomAmt * uOpacity;
  o = vec4(color * alpha + bloom, alpha);
}`,
};

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export function initInkFluid(canvas, opts = {}) {
  if (!canvas || typeof window === 'undefined') return null;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  if (opts.enabled === false) return null;

  const coarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);

  const gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false,
    depth: false, stencil: false, powerPreference: 'default',
  });
  if (!gl) return null;
  if (!gl.getExtension('EXT_color_buffer_float')) return null;
  const linearFloat = Boolean(gl.getExtension('OES_texture_float_linear'));
  if (!linearFloat) return null; // nearest-filtered dye looks broken; stay grid-only

  const CFG = {
    sim: coarse ? 112 : 128,
    dye: coarse ? 512 : 896,
    bloom: coarse ? 192 : 256,
    pressureIters: coarse ? 16 : 20,
    curl: 30,
    velocityDissipation: 0.2,
    pressureDecay: 0.8,
    splatRadius: 0.0017,
    force: 5000,
    dprCap: coarse ? 1.25 : 1.5,
  };

  let lastGlyphCxFrac = null;
  let lastGlyphBoxKey = '';
  let lastAudioMode = 'idle';
  let prevBass = 0;
  let lastBeatRippleAt = 0;
  let darkMode = Boolean(opts.dark);
  let palette = deriveInkPalette(opts.brand || '#9161c6', { dark: darkMode });
  let palettePos = 0; // cycles slowly with distance travelled

  // --- GL plumbing -------------------------------------------------------
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('[ink] shader failed', gl.getShaderInfoLog(sh));
      return null;
    }
    return sh;
  };
  const vert = compile(gl.VERTEX_SHADER, VERT);
  if (!vert) return null;
  const shaders = [vert];
  const programs = {};
  for (const [name, src] of Object.entries(FRAG)) {
    const frag = compile(gl.FRAGMENT_SHADER, src);
    if (!frag) return null;
    shaders.push(frag);
    const prog = gl.createProgram();
    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      uniforms[info.name] = gl.getUniformLocation(prog, info.name);
    }
    programs[name] = { prog, uniforms };
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function makeFbo(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return {
      tex, fb, w, h, texel: [1 / w, 1 / h],
      bind(unit) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; },
    };
  }
  const makeDouble = (w, h) => {
    const d = { read: makeFbo(w, h), write: makeFbo(w, h) };
    d.swap = () => { const t = d.read; d.read = d.write; d.write = t; };
    return d;
  };
  const dropFbo = (f) => { if (f) { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fb); } };

  let dye; let velocity; let divergence; let curlFbo; let pressure; let bloomA; let bloomB;
  let glyphMask = null;
  let glyphText = opts.glyphText === null ? '' : String(opts.glyphText || 'VANE');
  let glyphLines = Array.isArray(opts.glyphLines) && opts.glyphLines.length ? opts.glyphLines : null;
  let glyphStrength = 0; // 0..1, ramps in while active, out when idle

  function getBoxKey() {
    if (typeof opts.glyphBox !== 'function') return '';
    const b = opts.glyphBox();
    if (!b) return '';
    return [b.left, b.top, b.width, b.height].map((v) => Math.round((Number(v) || 0) * 100)).join(':');
  }

  function buildGlyphMask(w, h) {
    if (glyphMask) { gl.deleteTexture(glyphMask.tex); glyphMask = null; }
    if (!glyphText && !glyphLines?.length) return;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#fff';
    // Soft mask edge: letters should read as condensed ink, not a sticker.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Canvas y is down, GL uv y is up: flip by drawing mirrored.
    ctx.save();
    ctx.translate(0, h);
    ctx.scale(1, -1);
    if (glyphLines?.length && typeof opts.glyphBox === 'function') {
      const box = opts.glyphBox();
      lastGlyphBoxKey = getBoxKey();
      const layout = stackedGlyphLayout(w, h, glyphLines, box);
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = Math.max(2, layout.fontPx * 0.045);
      try { ctx.letterSpacing = `${layout.letterSpacingPx}px`; } catch { /* older engines */ }
      ctx.font = `800 ${layout.fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      const startY = layout.cy - ((layout.lines.length - 1) * layout.lineHeight) / 2;
      layout.lines.forEach((line, idx) => {
        ctx.fillText(line, layout.cx, h - (startY + idx * layout.lineHeight));
      });
    } else if (glyphLines?.length) {
      const layout = stackedGlyphLayout(w, h, glyphLines, null);
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = Math.max(2, layout.fontPx * 0.045);
      try { ctx.letterSpacing = `${layout.letterSpacingPx}px`; } catch { /* older engines */ }
      ctx.font = `800 ${layout.fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      const startY = layout.cy - ((layout.lines.length - 1) * layout.lineHeight) / 2;
      layout.lines.forEach((line, idx) => {
        ctx.fillText(line, layout.cx, h - (startY + idx * layout.lineHeight));
      });
    } else {
      const layout = glyphLayout(w, h, glyphText);
      const { word, fontPx, cy, letterSpacingPx } = layout;
      const cxFrac = typeof opts.glyphCx === 'function' ? opts.glyphCx() : (opts.glyphCx ?? 0.5);
      lastGlyphCxFrac = cxFrac;
      const cx = w * Math.min(0.85, Math.max(0.15, cxFrac));
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = Math.max(2, fontPx * 0.045);
      try { ctx.letterSpacing = `${letterSpacingPx}px`; } catch { /* older engines */ }
      ctx.font = `800 ${fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillText(word, cx, h - cy);
    }
    ctx.restore();
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    glyphMask = { tex, bind(unit) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; } };
  }
  let sized = false;

  function resolution(base) {
    const aspect = canvas.width / Math.max(1, canvas.height);
    const big = Math.round(base * (aspect < 1 ? 1 / aspect : aspect));
    return aspect >= 1 ? [big, base] : [base, big];
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, CFG.dprCap);
    const w = Math.max(2, Math.floor(rect.width * dpr));
    const h = Math.max(2, Math.floor(rect.height * dpr));
    if (sized && canvas.width === w && canvas.height === h) return false;
    canvas.width = w;
    canvas.height = h;
    for (const t of [dye, velocity, pressure]) { if (t) { dropFbo(t.read); dropFbo(t.write); } }
    for (const t of [divergence, curlFbo, bloomA, bloomB]) dropFbo(t);
    const [sw, sh] = resolution(CFG.sim);
    const [dw, dh] = resolution(CFG.dye);
    const [bw, bh] = resolution(CFG.bloom);
    dye = makeDouble(dw, dh);
    velocity = makeDouble(sw, sh);
    divergence = makeFbo(sw, sh);
    curlFbo = makeFbo(sw, sh);
    pressure = makeDouble(sw, sh);
    bloomA = makeFbo(bw, bh);
    bloomB = makeFbo(bw, bh);
    buildGlyphMask(dw, dh);
    sized = true;
    return true;
  }

  function use(name, target) {
    const { prog, uniforms } = programs[name];
    gl.useProgram(prog);
    const texel = target ? target.texel : dye.read.texel;
    if (uniforms.uTexel) gl.uniform2f(uniforms.uTexel, texel[0], texel[1]);
    return uniforms;
  }
  function blit(target) {
    if (target) {
      gl.viewport(0, 0, target.w, target.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    } else {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function clearField(field) {
    const u = use('scale', field.write);
    gl.uniform1i(u.uTexture, field.read.bind(0));
    gl.uniform1f(u.uValue, 0);
    blit(field.write);
    field.swap();
  }

  function splat(x, y, dx, dy, color, density, radiusMul = 1) {
    const aspect = canvas.width / Math.max(1, canvas.height);
    let radius = CFG.splatRadius * radiusMul;
    if (aspect > 1) radius *= aspect;
    let u = use('splat', velocity.write);
    gl.uniform1i(u.uTarget, velocity.read.bind(0));
    gl.uniform1f(u.uAspect, aspect);
    gl.uniform1f(u.uRadius, radius);
    gl.uniform2f(u.uPoint, x, y);
    gl.uniform3f(u.uColor, dx, dy, 0);
    gl.uniform1f(u.uDensity, 0);
    blit(velocity.write);
    velocity.swap();
    u = use('splat', dye.write);
    gl.uniform1i(u.uTarget, dye.read.bind(0));
    gl.uniform1f(u.uAspect, aspect);
    gl.uniform1f(u.uRadius, radius);
    gl.uniform2f(u.uPoint, x, y);
    gl.uniform3f(u.uColor, color[0] * density, color[1] * density, color[2] * density);
    gl.uniform1f(u.uDensity, density);
    blit(dye.write);
    dye.swap();
  }

  function step(dt, dyeDissipation, iters) {
    gl.disable(gl.BLEND);
    let u = use('curl', curlFbo);
    gl.uniform1i(u.uVelocity, velocity.read.bind(0));
    blit(curlFbo);
    u = use('vorticity', velocity.write);
    gl.uniform1i(u.uVelocity, velocity.read.bind(0));
    gl.uniform1i(u.uCurl, curlFbo.bind(1));
    gl.uniform1f(u.uCurlAmt, CFG.curl);
    gl.uniform1f(u.uDt, dt);
    blit(velocity.write);
    velocity.swap();
    u = use('divergence', divergence);
    gl.uniform1i(u.uVelocity, velocity.read.bind(0));
    blit(divergence);
    u = use('scale', pressure.write);
    gl.uniform1i(u.uTexture, pressure.read.bind(0));
    gl.uniform1f(u.uValue, CFG.pressureDecay);
    blit(pressure.write);
    pressure.swap();
    u = use('pressure', pressure.write);
    gl.uniform1i(u.uDivergence, divergence.bind(0));
    for (let i = 0; i < iters; i++) {
      gl.uniform1i(u.uPressure, pressure.read.bind(1));
      blit(pressure.write);
      pressure.swap();
    }
    u = use('gradient', velocity.write);
    gl.uniform1i(u.uPressure, pressure.read.bind(0));
    gl.uniform1i(u.uVelocity, velocity.read.bind(1));
    blit(velocity.write);
    velocity.swap();
    u = use('advect', velocity.write);
    gl.uniform2f(u.uSimTexel, velocity.read.texel[0], velocity.read.texel[1]);
    gl.uniform1i(u.uVelocity, velocity.read.bind(0));
    gl.uniform1i(u.uSource, velocity.read.bind(0));
    gl.uniform1f(u.uDt, dt);
    gl.uniform1f(u.uDissipation, CFG.velocityDissipation);
    blit(velocity.write);
    velocity.swap();
    u = use('advect', dye.write);
    gl.uniform2f(u.uSimTexel, velocity.read.texel[0], velocity.read.texel[1]);
    gl.uniform1i(u.uVelocity, velocity.read.bind(0));
    gl.uniform1i(u.uSource, dye.read.bind(1));
    gl.uniform1f(u.uDt, dt);
    gl.uniform1f(u.uDissipation, dyeDissipation);
    blit(dye.write);
    dye.swap();
  }

  function render(opacity, bloomAmt) {
    if (bloomAmt > 0) {
      let u = use('prefilter', bloomA);
      gl.uniform1i(u.uTexture, dye.read.bind(0));
      gl.uniform1f(u.uThreshold, 0.75);
      blit(bloomA);
      u = use('blur', bloomB);
      for (let i = 0; i < 4; i++) {
        const s = i + 1;
        gl.uniform2f(u.uDir, bloomA.texel[0] * s, 0);
        gl.uniform1i(u.uTexture, bloomA.bind(0));
        blit(bloomB);
        gl.uniform2f(u.uDir, 0, bloomA.texel[1] * s);
        gl.uniform1i(u.uTexture, bloomB.bind(0));
        blit(bloomA);
      }
    }
    const u = use('display', null);
    gl.uniform1i(u.uDye, dye.read.bind(0));
    gl.uniform1i(u.uBloom, bloomA.bind(1));
    gl.uniform2f(u.uLight, light.x, light.y);
    gl.uniform1f(u.uAspect, canvas.width / Math.max(1, canvas.height));
    gl.uniform1f(u.uOpacity, opacity);
    gl.uniform1f(u.uBloomAmt, bloomAmt);
    gl.clearColor(0, 0, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clear(gl.COLOR_BUFFER_BIT);
    blit(null);
  }

  // --- Interaction -------------------------------------------------------
  const light = { x: 0.5, y: 0.6, tx: 0.5, ty: 0.6 };
  let running = false;
  let raf = 0;
  let lastFrame = 0;
  let lastInput = 0;
  let frames = 0;
  let frameEma = 16;
  let tier = 0; // 0 full, 1 no bloom + fewer iters, 2 also half-rate sim
  let slowFrames = 0;
  let prevPoint = null;
  const pending = [];
  let destroyed = false;

  const currentColor = () => {
    const i = Math.floor(palettePos) % palette.length;
    const j = (i + 1) % palette.length;
    const t = palettePos - Math.floor(palettePos);
    return palette[i].map((v, k) => v + (palette[j][k] - v) * t);
  };

  function setState(state) {
    canvas.dataset.inkState = state;
    canvas.classList.toggle('is-live', state === 'live');
  }

  function wake() {
    if (destroyed || running) return;
    if (document.hidden || opts.shouldPause?.()) {
      setState('paused');
      return;
    }
    if (!sized) resize();
    else if (dye && typeof opts.glyphBox === 'function') {
      const nextKey = getBoxKey();
      if (nextKey && nextKey !== lastGlyphBoxKey) {
        buildGlyphMask(dye.read.w, dye.read.h);
      }
    } else if (dye && typeof opts.glyphCx === 'function') {
      const nextCx = opts.glyphCx();
      if (lastGlyphCxFrac !== null && Math.abs(nextCx - lastGlyphCxFrac) > 0.02) {
        buildGlyphMask(dye.read.w, dye.read.h);
      }
    }
    running = true;
    lastFrame = performance.now();
    setState('live');
    raf = requestAnimationFrame(loop);
  }

  function sleep(clear = true) {
    running = false;
    glyphStrength = 0;
    cancelAnimationFrame(raf);
    if (clear && sized) {
      clearField(dye);
      clearField(velocity);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    setState('idle');
  }

  function loop(now) {
    if (!running || destroyed) return;
    if (document.hidden || opts.shouldPause?.()) {
      running = false;
      cancelAnimationFrame(raf);
      raf = 0;
      setState('paused');
      return;
    }
    raf = requestAnimationFrame(loop);
    const frameMs = now - lastFrame;
    lastFrame = now;
    if (canvas.dataset.inkState === 'paused') setState('live');
    frameEma = frameEma * 0.92 + Math.min(frameMs, 100) * 0.08;
    if (frameEma > 22 && tier < 2) {
      if (++slowFrames > 45) { tier++; slowFrames = 0; }
    } else slowFrames = Math.max(0, slowFrames - 1);

    const audio = !coarse && typeof opts.getAudio === 'function' ? opts.getAudio() : null;
    const audioActive = Boolean(audio?.active);
    lastAudioMode = audioActive ? (audio.mode || 'pulse') : 'idle';
    const idleMs = now - lastInput;
    const fade = audioActive ? { dissipation: 0.92, opacity: 1, clear: false } : idleFade(idleMs);
    if (!audioActive && fade.clear) { sleep(true); return; }

    if (audioActive && now - lastBeatRippleAt > 240) {
      const bass = clamp(Number(audio.bass) || 0, 0, 1);
      const kick = audio.mode === 'fft'
        ? (bass > 0.28 && bass - prevBass > 0.048)
        : (bass > 0.28 && now - lastBeatRippleAt > 1250);
      prevBass = bass;
      if (kick) {
        lastBeatRippleAt = now;
        const box = typeof opts.glyphBox === 'function' ? opts.glyphBox() : null;
        const rx = box ? clamp(box.left + box.width * 0.5, 0.15, 0.85) : 0.31;
        const ry = box ? clamp(1 - (box.top + box.height * 0.5), 0.2, 0.8) : 0.52;
        const lobes = audio.mode === 'fft' ? 6 : 4;
        const forceMag = audio.mode === 'fft' ? (480 + bass * 680) : 340;
        const angleOff = Math.random() * Math.PI * 2;
        for (let i = 0; i < lobes; i++) {
          const a = angleOff + (i / lobes) * Math.PI * 2;
          pending.push({
            x: rx + Math.cos(a) * 0.055,
            y: ry + Math.sin(a) * 0.08,
            dx: (Math.cos(a) * forceMag) / CFG.force,
            dy: (Math.sin(a) * forceMag) / CFG.force,
            density: audio.mode === 'fft' ? (0.28 + bass * 0.32) : 0.22,
            radiusMul: 0.72,
          });
        }
        palettePos += 0.28 + (Number(audio.centroid) || 0.5) * 0.55;
      }
    } else if (!audioActive) {
      prevBass = 0;
    }

    // Apply queued pointer splats, interpolating along each segment so a
    // fast sweep lays a continuous ribbon instead of a dotted line.
    const aspect = canvas.width / Math.max(1, canvas.height);
    if (pending.length > 14) pending.splice(0, pending.length - 14);
    while (pending.length) {
      const m = pending.shift();
      const dist = Math.hypot(m.dx, m.dy);
      const steps = clamp(Math.ceil(dist / 0.012), 1, 24);
      for (let i = 1; i <= steps; i++) {
        const x = m.x - m.dx * (1 - i / steps);
        const y = m.y - m.dy * (1 - i / steps);
        let dx = (m.dx / steps) * CFG.force;
        let dy = (m.dy / steps) * CFG.force;
        if (aspect < 1) dx *= aspect; else dy /= aspect;
        palettePos += dist / steps * 1.6;
        splat(x, y, dx, dy, currentColor(), m.density / Math.sqrt(steps), m.radiusMul || 1);
      }
    }

    const dt = Math.min(frameMs / 1000, 1 / 60) || 1 / 60;
    const iters = tier === 0 ? CFG.pressureIters : tier === 1 ? 12 : 10;
    if (tier < 2 || frames % 2 === 0) step(dt, fade.dissipation, iters);
    // Letters condense while the pointer has been active recently, then
    // release so the idle timeline can dissolve everything back to grid.
    const vocalMid = audioActive ? clamp(Number(audio.mid) || 0, 0, 1) : 0;
    const trebleLift = audioActive ? clamp(Number(audio.treble) || 0, 0, 1) : 0;
    const pointerTarget = idleMs < 1800 ? 1 : 0;
    const audioTarget = audioActive ? clamp(0.42 + vocalMid * 0.5, 0.42, 0.88) : 0;
    const glyphTarget = glyphMask ? Math.max(pointerTarget, audioTarget) : 0;
    // Real elapsed time, not sim dt: on a slow GPU the letters must still
    // form in about a second of activity, not a second of sim frames.
    const realDt = Math.min(frameMs / 1000, 0.1);
    glyphStrength += (glyphTarget - glyphStrength) * Math.min(1, realDt * (glyphTarget ? 1.8 : 2.4));
    if (glyphMask && glyphStrength > 0.01) {
      const u = use('glyph', dye.write);
      gl.uniform1i(u.uDye, dye.read.bind(0));
      gl.uniform1i(u.uMask, glyphMask.bind(1));
      const c = audioActive ? currentColor() : palette[0];
      gl.uniform3f(u.uColor, c[0], c[1], c[2]);
      gl.uniform1f(u.uRate, (1 - Math.exp(-realDt * (audioActive ? 2.4 : 2.1))) * glyphStrength);
      gl.uniform1f(u.uOutsideFade, (1 - Math.exp(-realDt * 0.9)) * glyphStrength);
      blit(dye.write);
      dye.swap();
    }
    light.x += (light.tx - light.x) * 0.08;
    light.y += (light.ty - light.y) * 0.08;
    render(fade.opacity, tier === 0 ? (0.12 + trebleLift * 0.08) : 0);
    frames++;
  }

  function pointFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1),
    };
  }

  const BLOCKED = 'button, a, input, textarea, select, [role="button"], .rail, .transport, .panel, .lyric-overlay, .gate__form, .stage-lanyard__head';
  const blocked = (event) => Boolean(event.target?.closest?.(BLOCKED)) || Boolean(opts.isBlockedTarget?.(event));

  function onMove(event) {
    if (destroyed || event.isPrimary === false || document.hidden || opts.shouldPause?.()) { prevPoint = null; return; }
    const isTouch = event.pointerType === 'touch' || event.pointerType === 'pen';
    if (isTouch) {
      // Touch only inks while dragging on the stage (the card gesture);
      // list scrolling and seek drags stay clean.
      if (!event.target?.closest?.('#stageBox, .stage')) { prevPoint = null; return; }
    } else if (blocked(event)) {
      prevPoint = null;
      return;
    }
    const p = pointFromEvent(event);
    if (!p) return;
    light.tx = p.x;
    light.ty = p.y;
    if (prevPoint) {
      const dx = p.x - prevPoint.x;
      const dy = p.y - prevPoint.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.0004) {
        pending.push({ x: p.x, y: p.y, dx, dy, density: isTouch ? 0.34 : 0.42 });
        lastInput = performance.now();
        wake();
      }
    }
    prevPoint = p;
  }

  function onDown(event) {
    if (destroyed || event.isPrimary === false || event.button !== 0 || document.hidden || opts.shouldPause?.()) return;
    if (event.pointerType === 'touch') return; // tap on card = flip; never burst
    if (blocked(event)) return;
    const p = pointFromEvent(event);
    if (!p) return;
    if (!sized) resize();
    light.tx = light.x = p.x;
    light.ty = light.y = p.y;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const lobes = 9;
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * Math.PI * 2 + Math.random() * 0.2;
      const force = 850 + Math.random() * 450;
      const offset = 0.03;
      pending.push({
        x: clamp(p.x + (Math.cos(a) * offset) / aspect, 0, 1),
        y: clamp(p.y + Math.sin(a) * offset, 0, 1),
        dx: (Math.cos(a) * force) / CFG.force,
        dy: (Math.sin(a) * force) / CFG.force,
        density: 0.55,
        radiusMul: 0.55,
      });
    }
    palettePos += 0.7;
    lastInput = performance.now();
    wake();
  }

  const resetPointer = () => { prevPoint = null; };
  const onUp = (e) => { if (e.pointerType !== 'mouse') resetPointer(); };
  const onVisibility = () => {
    if (document.hidden && running) {
      running = false;
      cancelAnimationFrame(raf);
      raf = 0;
      setState('paused');
    } else if (!document.hidden && !running && canvas.dataset.inkState === 'paused' && !opts.shouldPause?.()) {
      lastInput = performance.now();
      wake();
    }
  };
  const onContextLost = (e) => {
    e.preventDefault();
    sleep(false);
    canvas.style.display = 'none';
    setState('unavailable');
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', resetPointer, { passive: true });
  window.addEventListener('blur', resetPointer);
  document.addEventListener('pointerleave', resetPointer);
  document.addEventListener('visibilitychange', onVisibility);

  let resizeTimer = 0;
  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (!destroyed && resize() && running) lastInput = performance.now(); }, 120);
    })
    : null;
  ro?.observe(canvas);

  canvas.addEventListener('webglcontextlost', onContextLost);

  setState('idle');
  resize();

  return {
    setGlyphText(text) {
      glyphText = text === null ? '' : String(text || 'VANE');
      glyphLines = null;
      if (dye) buildGlyphMask(dye.read.w, dye.read.h);
    },
    setGlyphLines(lines) {
      glyphLines = Array.isArray(lines) && lines.length ? lines : null;
      if (dye) buildGlyphMask(dye.read.w, dye.read.h);
    },
    wakeForAudio() {
      if (destroyed || coarse || running) return;
      if (document.hidden || opts.shouldPause?.()) return;
      const a = typeof opts.getAudio === 'function' ? opts.getAudio() : null;
      if (a?.active) {
        lastInput = performance.now() - 2000;
        wake();
      }
    },
    setBrand(hex, nextDark) {
      if (typeof nextDark === 'boolean') darkMode = nextDark;
      // Existing ink keeps its colour and fades on the idle timeline;
      // only new splats take the new theme. No hard clear on theme switch.
      palette = deriveInkPalette(hex, { dark: darkMode });
    },
    pause() {
      if (destroyed) return;
      if (running) {
        running = false;
        cancelAnimationFrame(raf);
        raf = 0;
        setState('paused');
      }
    },
    stats() {
      return {
        running, tier, frames,
        dark: darkMode,
        frameEmaMs: Math.round(frameEma * 10) / 10,
        idleMs: lastInput ? Math.round(performance.now() - lastInput) : null,
        state: canvas.dataset.inkState || 'idle',
        audioMode: lastAudioMode,
        glyph: glyphLines ? glyphLines.join('/') : (glyphText || null),
        glyphStrength: Math.round(glyphStrength * 100) / 100,
        dye: dye ? [dye.read.w, dye.read.h] : null,
        sim: velocity ? [velocity.read.w, velocity.read.h] : null,
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sleep(false);
      clearTimeout(resizeTimer);
      resizeTimer = 0;
      ro?.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', resetPointer);
      window.removeEventListener('blur', resetPointer);
      document.removeEventListener('pointerleave', resetPointer);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      try {
        for (const t of [dye, velocity, pressure]) { if (t) { dropFbo(t.read); dropFbo(t.write); } }
        for (const t of [divergence, curlFbo, bloomA, bloomB]) dropFbo(t);
        if (glyphMask) { gl.deleteTexture(glyphMask.tex); glyphMask = null; }
        for (const p of Object.values(programs)) { if (p?.prog) gl.deleteProgram(p.prog); }
        for (const sh of shaders) { if (sh) gl.deleteShader(sh); }
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch { /* context already lost */ }
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
