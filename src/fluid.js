/*
 * Fluid background: a trimmed port of "WebGL Fluid Simulation" by Pavel Dobryakov
 * (https://github.com/PavelDoGreat/WebGL-Fluid-Simulation), used under the MIT licence below.
 *
 * MIT License
 *
 * Copyright (c) 2017 Pavel Dobryakov
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// What changed from the original: the GUI, bloom, sunrays, textures and every outside hook are gone (no network, no assets);
// the settings are lighter; the canvas sits behind the page, so the pointer is read from the window. The dye is not a colour:
// its three channels are amounts of three palette colours, and the picture is always a mix of the palette and the ground.
// So the background can move freely and still never leaves the range the text contrast was checked against (backdroppalette.js).
import { INK } from './backdroppalette.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Fixed settings. Lower resolutions and fewer iterations than the original defaults: this is a backdrop, not the main show.
const CFG = {
  SIM_RESOLUTION: 128, DYE_RESOLUTION: 512,
  DENSITY_DISSIPATION: 0.985, VELOCITY_DISSIPATION: 0.985, PRESSURE_DISSIPATION: 0.8, PRESSURE_ITERATIONS: 12,
  CURL: 4, SPLAT_RADIUS: 0.4, // little curl: broad, smooth currents instead of fine marbling
};
const FRAME_MS = 33;        // ~30 fps is plenty for a background
const DT_MAX = 0.0166 * 2;  // a stalled frame must not blow the simulation up
const STATIC_STEPS = 40;    // reduced motion: how far the fluid develops before the one still frame

// ---- shaders (the original's, minus the dithering and sunrays ones) ----
const BASE_VERT = `
  precision highp float;

  attribute vec2 aPosition;
  varying vec2 vUv;
  varying vec2 vL;
  varying vec2 vR;
  varying vec2 vT;
  varying vec2 vB;
  uniform vec2 texelSize;

  void main () {
    vUv = aPosition * 0.5 + 0.5;
    vL = vUv - vec2(texelSize.x, 0.0);
    vR = vUv + vec2(texelSize.x, 0.0);
    vT = vUv + vec2(0.0, texelSize.y);
    vB = vUv - vec2(0.0, texelSize.y);
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const CLEAR_FRAG = `
  precision mediump float;
  precision mediump sampler2D;

  varying highp vec2 vUv;
  uniform sampler2D uTexture;
  uniform float value;

  void main () {
    gl_FragColor = value * texture2D(uTexture, vUv);
  }
`;

const displayFrag = (shading) => `
  precision highp float;
  precision highp sampler2D;

  varying vec2 vUv;
  ${shading ? 'varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;' : ''}
  uniform sampler2D uTexture;
  uniform vec3 uGround;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform vec3 uC;
  uniform float uShade;
  uniform float uInk;     // calm: the dye is a colour, covering at most this much of the ground
  ${shading ? 'uniform vec2 texelSize;' : ''}

  void main () {
    vec3 w = max(texture2D(uTexture, vUv).rgb, 0.0);
    float total = w.r + w.g + w.b;
    vec3 tint = (w.r * uA + w.g * uB + w.b * uC) / max(total, 0.0001);
    vec3 c = mix(uGround, tint, 1.0 - exp(-total));
    if (uInk > 0.0) {
      float m = max(w.r, max(w.g, w.b));
      c = mix(uGround, w / max(m, 0.0001), uInk * (1.0 - exp(-2.0 * m)));
    }
    ${shading ? `
    float dx = length(texture2D(uTexture, vR).rgb) - length(texture2D(uTexture, vL).rgb);
    float dy = length(texture2D(uTexture, vT).rgb) - length(texture2D(uTexture, vB).rgb);
    vec3 n = normalize(vec3(dx, dy, length(texelSize) * 30.0));
    c *= mix(uShade, 1.0, clamp(n.z, 0.0, 1.0));` : ''}
    gl_FragColor = vec4(c, 1.0);
  }
`;

const SPLAT_FRAG = `
  precision highp float;
  precision highp sampler2D;

  varying vec2 vUv;
  uniform sampler2D uTarget;
  uniform float aspectRatio;
  uniform vec3 color;
  uniform vec2 point;
  uniform float radius;

  void main () {
    vec2 p = vUv - point.xy;
    p.x *= aspectRatio;
    vec3 splat = exp(-dot(p, p) / radius) * color;
    vec3 base = texture2D(uTarget, vUv).xyz;
    gl_FragColor = vec4(base + splat, 1.0);
  }
`;

// Used when the GPU cannot filter half-float textures: the same bilinear sample, done by hand.
const ADVECTION_MANUAL_FRAG = `
  precision highp float;
  precision highp sampler2D;

  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uSource;
  uniform vec2 texelSize;
  uniform vec2 dyeTexelSize;
  uniform float dt;
  uniform float dissipation;

  vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
    vec2 st = uv / tsize - 0.5;

    vec2 iuv = floor(st);
    vec2 fuv = fract(st);

    vec4 a = texture2D(sam, (iuv + vec2(0.5, 0.5)) * tsize);
    vec4 b = texture2D(sam, (iuv + vec2(1.5, 0.5)) * tsize);
    vec4 c = texture2D(sam, (iuv + vec2(0.5, 1.5)) * tsize);
    vec4 d = texture2D(sam, (iuv + vec2(1.5, 1.5)) * tsize);

    return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
  }

  void main () {
    vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
    gl_FragColor = dissipation * bilerp(uSource, coord, dyeTexelSize);
    gl_FragColor.a = 1.0;
  }
`;

const ADVECTION_FRAG = `
  precision highp float;
  precision highp sampler2D;

  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uSource;
  uniform vec2 texelSize;
  uniform float dt;
  uniform float dissipation;

  void main () {
    vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
    gl_FragColor = dissipation * texture2D(uSource, coord);
    gl_FragColor.a = 1.0;
  }
`;

const DIVERGENCE_FRAG = `
  precision mediump float;
  precision mediump sampler2D;

  varying highp vec2 vUv;
  varying highp vec2 vL;
  varying highp vec2 vR;
  varying highp vec2 vT;
  varying highp vec2 vB;
  uniform sampler2D uVelocity;

  void main () {
    float L = texture2D(uVelocity, vL).x;
    float R = texture2D(uVelocity, vR).x;
    float T = texture2D(uVelocity, vT).y;
    float B = texture2D(uVelocity, vB).y;

    vec2 C = texture2D(uVelocity, vUv).xy;
    if (vL.x < 0.0) { L = -C.x; }
    if (vR.x > 1.0) { R = -C.x; }
    if (vT.y > 1.0) { T = -C.y; }
    if (vB.y < 0.0) { B = -C.y; }

    float div = 0.5 * (R - L + T - B);
    gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
  }
`;

const CURL_FRAG = `
  precision mediump float;
  precision mediump sampler2D;

  varying highp vec2 vUv;
  varying highp vec2 vL;
  varying highp vec2 vR;
  varying highp vec2 vT;
  varying highp vec2 vB;
  uniform sampler2D uVelocity;

  void main () {
    float L = texture2D(uVelocity, vL).y;
    float R = texture2D(uVelocity, vR).y;
    float T = texture2D(uVelocity, vT).x;
    float B = texture2D(uVelocity, vB).x;
    float vorticity = R - L - T + B;
    gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
  }
`;

const VORTICITY_FRAG = `
  precision highp float;
  precision highp sampler2D;

  varying vec2 vUv;
  varying vec2 vL;
  varying vec2 vR;
  varying vec2 vT;
  varying vec2 vB;
  uniform sampler2D uVelocity;
  uniform sampler2D uCurl;
  uniform float curl;
  uniform float dt;

  void main () {
    float L = texture2D(uCurl, vL).x;
    float R = texture2D(uCurl, vR).x;
    float T = texture2D(uCurl, vT).x;
    float B = texture2D(uCurl, vB).x;
    float C = texture2D(uCurl, vUv).x;

    vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
    force /= length(force) + 0.0001;
    force *= curl * C;
    force.y *= -1.0;

    vec2 vel = texture2D(uVelocity, vUv).xy;
    vel += force * dt;

    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

const PRESSURE_FRAG = `
  precision mediump float;
  precision mediump sampler2D;

  varying highp vec2 vUv;
  varying highp vec2 vL;
  varying highp vec2 vR;
  varying highp vec2 vT;
  varying highp vec2 vB;
  uniform sampler2D uPressure;
  uniform sampler2D uDivergence;

  void main () {
    float L = texture2D(uPressure, vL).x;
    float R = texture2D(uPressure, vR).x;
    float T = texture2D(uPressure, vT).x;
    float B = texture2D(uPressure, vB).x;
    float C = texture2D(uPressure, vUv).x;
    float divergence = texture2D(uDivergence, vUv).x;
    float pressure = (L + R + B + T - divergence) * 0.25;
    gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
  }
`;

const GRADIENT_SUBTRACT_FRAG = `
  precision mediump float;
  precision mediump sampler2D;

  varying highp vec2 vUv;
  varying highp vec2 vL;
  varying highp vec2 vR;
  varying highp vec2 vT;
  varying highp vec2 vB;
  uniform sampler2D uPressure;
  uniform sampler2D uVelocity;

  void main () {
    float L = texture2D(uPressure, vL).x;
    float R = texture2D(uPressure, vR).x;
    float T = texture2D(uPressure, vT).x;
    float B = texture2D(uPressure, vB).x;
    vec2 velocity = texture2D(uVelocity, vUv).xy;
    velocity.xy -= vec2(R - L, T - B);
    gl_FragColor = vec4(velocity, 0.0, 1.0);
  }
`;

const isMobile = () => /Mobi|Android/i.test(navigator.userAgent);

// Drawing slower than the screen for about two seconds lowers the resolution a step; a long smooth stretch raises it again.
function makeGovernor() {
  let quality = 1, slow = 0, seen = 0, downAt = -Infinity, gapSum = 0, gapN = 0, stuck = false;
  return {
    get quality() { return quality; },
    get stuck() { return stuck; },
    drawn(gap) {
      if (++seen <= 20) return false;
      slow = gap > 50 ? slow + 1 : Math.max(0, slow - 1);
      if (slow <= 45) return false;
      slow = 0;
      downAt = performance.now();
      gapSum = 0; gapN = 0;
      if (quality <= 0.46) { stuck = true; return false; }
      quality *= 0.8;
      return true;
    },
    raf(gap, now) {
      if (gap < 250) { gapSum += gap; gapN++; }
      if (gapN < 120) return false;
      const avg = gapSum / gapN;
      gapSum = 0; gapN = 0;
      if (avg < 20 && quality < 1 && now - downAt >= 60000) { quality = Math.min(1, quality * 1.1); slow = 0; return true; }
      return false;
    },
  };
}

// opts: { palette, level, small, onSlow(), onLost() }. Returns null when WebGL is not available. The canvas goes into <html>
// behind the page (z-index -1). onLost is called once if the drawing context is lost, after everything here is cleaned up;
// onSlow when drawing stays slow at the lowest resolution, so the page can drop its own blur.
export function mountFluid(opts = {}) {
  const doc = document, win = window;
  const canvas = doc.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  let palette = opts.palette;
  let level = { ...opts.level }; // { flow: 0..2, frameMs }
  let energy = 0; // 0..1: how loud the recording is
  const SIM = opts.small ? 64 : CFG.SIM_RESOLUTION, DYE = opts.small ? 256 : CFG.DYE_RESOLUTION;

  let gl = null;
  let ext = null;
  let shading = !isMobile();
  const programs = [], shaders = [], buffers = [];
  let program = {}, displayProgram = null;
  let blit = null;
  let simW = 0, simH = 0, dyeW = 0, dyeH = 0;
  let density = null, velocity = null, divergence = null, curl = null, pressure = null;
  let W = 0, H = 0;
  let lost = false, destroyed = false;

  // ---- GL setup: any failure here returns null, and the context is given back ----
  const releaseGL = () => {
    if (!gl) return;
    try {
      const kill = (f) => { if (f) { gl.deleteFramebuffer(f.fbo); gl.deleteTexture(f.texture); } };
      for (const d of [density, velocity, pressure]) if (d) { kill(d.read); kill(d.write); }
      kill(divergence); kill(curl);
      programs.forEach((p) => gl.deleteProgram(p));
      shaders.forEach((s) => gl.deleteShader(s));
      buffers.forEach((b) => gl.deleteBuffer(b));
    } catch {}
    let lose = null;
    try { lose = gl.getExtension('WEBGL_lose_context'); } catch {}
    if (lose) { try { lose.loseContext(); } catch {} }
  };

  function supportRenderTextureFormat(internalFormat, format, type) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return ok;
  }

  // Falls back R16F -> RG16F -> RGBA16F when the GPU cannot render to the narrower format.
  function getSupportedFormat(internalFormat, format, type) {
    if (!supportRenderTextureFormat(internalFormat, format, type)) {
      switch (internalFormat) {
        case gl.R16F: return getSupportedFormat(gl.RG16F, gl.RG, type);
        case gl.RG16F: return getSupportedFormat(gl.RGBA16F, gl.RGBA, type);
        default: return null;
      }
    }
    return { internalFormat, format };
  }

  function setupContext() {
    const params = { alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true } // no graphics chip: no moving background;
    gl = canvas.getContext('webgl2', params);
    const isWebGL2 = !!gl;
    if (!isWebGL2) gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params);
    if (!gl) throw new Error('no webgl');

    let halfFloat = null, linear;
    if (isWebGL2) {
      gl.getExtension('EXT_color_buffer_float');
      linear = gl.getExtension('OES_texture_float_linear');
    } else {
      halfFloat = gl.getExtension('OES_texture_half_float');
      linear = gl.getExtension('OES_texture_half_float_linear');
      if (!halfFloat) throw new Error('no half float');
    }
    gl.clearColor(0.0, 0.0, 0.0, 1.0);

    const type = isWebGL2 ? gl.HALF_FLOAT : halfFloat.HALF_FLOAT_OES;
    let rgba, rg, r;
    if (isWebGL2) {
      rgba = getSupportedFormat(gl.RGBA16F, gl.RGBA, type);
      rg = getSupportedFormat(gl.RG16F, gl.RG, type);
      r = getSupportedFormat(gl.R16F, gl.RED, type);
    } else {
      rgba = rg = r = getSupportedFormat(gl.RGBA, gl.RGBA, type);
    }
    if (!rgba || !rg || !r) throw new Error('no renderable float format');
    ext = { formatRGBA: rgba, formatRG: rg, formatR: r, halfFloatTexType: type, supportLinearFiltering: !!linear };
    if (!ext.supportLinearFiltering) shading = false; // the lit surface looks wrong without it
  }

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    shaders.push(shader);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    return shader;
  }

  function makeProgram(vs, fragSource) {
    const p = gl.createProgram();
    programs.push(p);
    gl.attachShader(p, vs);
    gl.attachShader(p, compileShader(gl.FRAGMENT_SHADER, fragSource));
    gl.bindAttribLocation(p, 0, 'aPosition'); // the quad buffer below feeds attribute 0
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    const uniforms = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const name = gl.getActiveUniform(p, i).name;
      uniforms[name] = gl.getUniformLocation(p, name);
    }
    return { program: p, uniforms, bind() { gl.useProgram(p); } };
  }

  function setupPrograms() {
    const vs = compileShader(gl.VERTEX_SHADER, BASE_VERT);
    program.clear = makeProgram(vs, CLEAR_FRAG);
    displayProgram = makeProgram(vs, displayFrag(shading));
    program.splat = makeProgram(vs, SPLAT_FRAG);
    program.advection = makeProgram(vs, ext.supportLinearFiltering ? ADVECTION_FRAG : ADVECTION_MANUAL_FRAG);
    program.divergence = makeProgram(vs, DIVERGENCE_FRAG);
    program.curl = makeProgram(vs, CURL_FRAG);
    program.vorticity = makeProgram(vs, VORTICITY_FRAG);
    program.pressure = makeProgram(vs, PRESSURE_FRAG);
    program.gradientSubtract = makeProgram(vs, GRADIENT_SUBTRACT_FRAG);

    const vb = gl.createBuffer(), ib = gl.createBuffer();
    buffers.push(vb, ib);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    blit = (destination) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, destination);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    };
  }

  // ---- framebuffers ----
  function createFBO(w, h, internalFormat, format, type, param) {
    gl.activeTexture(gl.TEXTURE0);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, param);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, param);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);

    return {
      texture, fbo, width: w, height: h,
      attach(id) {
        gl.activeTexture(gl.TEXTURE0 + id);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        return id;
      },
    };
  }
  const deleteFBO = (f) => { gl.deleteFramebuffer(f.fbo); gl.deleteTexture(f.texture); };

  function createDoubleFBO(w, h, internalFormat, format, type, param) {
    return {
      read: createFBO(w, h, internalFormat, format, type, param),
      write: createFBO(w, h, internalFormat, format, type, param),
      swap() { const t = this.read; this.read = this.write; this.write = t; },
    };
  }

  // Resizing keeps what is already on screen: the old contents are copied (scaled) into the new target.
  function resizeFBO(target, w, h, internalFormat, format, type, param) {
    const next = createFBO(w, h, internalFormat, format, type, param);
    program.clear.bind();
    gl.uniform1i(program.clear.uniforms.uTexture, target.attach(0));
    gl.uniform1f(program.clear.uniforms.value, 1);
    blit(next.fbo);
    return next;
  }

  function resizeDoubleFBO(target, w, h, internalFormat, format, type, param) {
    const oldRead = target.read, oldWrite = target.write;
    target.read = resizeFBO(oldRead, w, h, internalFormat, format, type, param);
    target.write = createFBO(w, h, internalFormat, format, type, param);
    deleteFBO(oldRead); deleteFBO(oldWrite);
    return target;
  }

  function getResolution(resolution) {
    let aspectRatio = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (aspectRatio < 1) aspectRatio = 1.0 / aspectRatio;
    const max = Math.round(resolution * aspectRatio);
    const min = Math.round(resolution);
    return gl.drawingBufferWidth > gl.drawingBufferHeight ? { width: max, height: min } : { width: min, height: max };
  }

  // Runs only when the canvas size or aspect changes the grid sizes; a quality step that leaves them the same costs nothing.
  function initFramebuffers() {
    const simRes = getResolution(SIM);
    const dyeRes = getResolution(DYE);
    if (density && simRes.width === simW && simRes.height === simH && dyeRes.width === dyeW && dyeRes.height === dyeH) return;
    simW = simRes.width; simH = simRes.height;
    dyeW = dyeRes.width; dyeH = dyeRes.height;

    const texType = ext.halfFloatTexType;
    const rgba = ext.formatRGBA, rg = ext.formatRG, r = ext.formatR;
    const filtering = ext.supportLinearFiltering ? gl.LINEAR : gl.NEAREST;
    gl.disable(gl.BLEND);

    if (density == null) density = createDoubleFBO(dyeW, dyeH, rgba.internalFormat, rgba.format, texType, filtering);
    else density = resizeDoubleFBO(density, dyeW, dyeH, rgba.internalFormat, rgba.format, texType, filtering);

    if (velocity == null) velocity = createDoubleFBO(simW, simH, rg.internalFormat, rg.format, texType, filtering);
    else velocity = resizeDoubleFBO(velocity, simW, simH, rg.internalFormat, rg.format, texType, filtering);

    // divergence, curl and pressure are scratch: rebuilt rather than copied
    if (divergence) deleteFBO(divergence);
    if (curl) deleteFBO(curl);
    if (pressure) { deleteFBO(pressure.read); deleteFBO(pressure.write); }
    divergence = createFBO(simW, simH, r.internalFormat, r.format, texType, gl.NEAREST);
    curl = createFBO(simW, simH, r.internalFormat, r.format, texType, gl.NEAREST);
    pressure = createDoubleFBO(simW, simH, r.internalFormat, r.format, texType, gl.NEAREST);

  }

  // ---- simulation ----
  function step(dt, ease = 1) {
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, simW, simH);
    const tx = 1.0 / simW, ty = 1.0 / simH;

    program.curl.bind();
    gl.uniform2f(program.curl.uniforms.texelSize, tx, ty);
    gl.uniform1i(program.curl.uniforms.uVelocity, velocity.read.attach(0));
    blit(curl.fbo);

    program.vorticity.bind();
    gl.uniform2f(program.vorticity.uniforms.texelSize, tx, ty);
    gl.uniform1i(program.vorticity.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(program.vorticity.uniforms.uCurl, curl.attach(1));
    gl.uniform1f(program.vorticity.uniforms.curl, level.cursorOnly ? 28 : CFG.CURL); // ink curls into wisps
    gl.uniform1f(program.vorticity.uniforms.dt, dt);
    blit(velocity.write.fbo);
    velocity.swap();

    program.divergence.bind();
    gl.uniform2f(program.divergence.uniforms.texelSize, tx, ty);
    gl.uniform1i(program.divergence.uniforms.uVelocity, velocity.read.attach(0));
    blit(divergence.fbo);

    program.clear.bind();
    gl.uniform1i(program.clear.uniforms.uTexture, pressure.read.attach(0));
    gl.uniform1f(program.clear.uniforms.value, CFG.PRESSURE_DISSIPATION);
    blit(pressure.write.fbo);
    pressure.swap();

    program.pressure.bind();
    gl.uniform2f(program.pressure.uniforms.texelSize, tx, ty);
    gl.uniform1i(program.pressure.uniforms.uDivergence, divergence.attach(0));
    for (let i = 0; i < CFG.PRESSURE_ITERATIONS; i++) {
      gl.uniform1i(program.pressure.uniforms.uPressure, pressure.read.attach(1));
      blit(pressure.write.fbo);
      pressure.swap();
    }

    program.gradientSubtract.bind();
    gl.uniform2f(program.gradientSubtract.uniforms.texelSize, tx, ty);
    gl.uniform1i(program.gradientSubtract.uniforms.uPressure, pressure.read.attach(0));
    gl.uniform1i(program.gradientSubtract.uniforms.uVelocity, velocity.read.attach(1));
    blit(velocity.write.fbo);
    velocity.swap();

    const adv = program.advection;
    adv.bind();
    gl.uniform2f(adv.uniforms.texelSize, tx, ty);
    if (!ext.supportLinearFiltering) gl.uniform2f(adv.uniforms.dyeTexelSize, tx, ty);
    const velocityId = velocity.read.attach(0);
    gl.uniform1i(adv.uniforms.uVelocity, velocityId);
    gl.uniform1i(adv.uniforms.uSource, velocityId);
    gl.uniform1f(adv.uniforms.dt, dt);
    gl.uniform1f(adv.uniforms.dissipation, (level.cursorOnly ? 0.85 : CFG.VELOCITY_DISSIPATION) ** ease);
    blit(velocity.write.fbo);
    velocity.swap();

    gl.viewport(0, 0, dyeW, dyeH);
    if (!ext.supportLinearFiltering) gl.uniform2f(adv.uniforms.dyeTexelSize, 1.0 / dyeW, 1.0 / dyeH);
    gl.uniform1i(adv.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(adv.uniforms.uSource, density.read.attach(1));
    gl.uniform1f(adv.uniforms.dissipation, (level.cursorOnly ? 0.74 : CFG.DENSITY_DISSIPATION) ** ease);
    blit(density.write.fbo);
    density.swap();
  }

  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  function render() {
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, width, height);
    displayProgram.bind();
    const u = displayProgram.uniforms;
    const pal = level.cursorOnly ? INK[rgb(palette.ground)[0] < 0.5 ? 'dark' : 'light'] : palette;
    if (shading) gl.uniform2f(u.texelSize, 1.0 / width, 1.0 / height);
    gl.uniform1i(u.uTexture, density.read.attach(0));
    gl.uniform3f(u.uGround, ...rgb(pal.ground));
    ['uA', 'uB', 'uC'].forEach((n, i) => gl.uniform3f(u[n], ...rgb(palette.dyes[i])));
    if (shading) gl.uniform1f(u.uShade, pal.shade);
    gl.uniform1f(u.uInk, pal.strength || 0);
    blit(null);
  }

  // x, y are 0..1 across the page (y from the top); dx, dy are the original's pointer velocity units
  function splat(x, y, dx, dy, color, radius = CFG.SPLAT_RADIUS) {
    gl.disable(gl.BLEND);
    const sp = program.splat;
    gl.viewport(0, 0, simW, simH);
    sp.bind();
    gl.uniform1i(sp.uniforms.uTarget, velocity.read.attach(0));
    gl.uniform1f(sp.uniforms.aspectRatio, W / H);
    gl.uniform2f(sp.uniforms.point, x, 1.0 - y);
    gl.uniform3f(sp.uniforms.color, dx, -dy, 1.0);
    gl.uniform1f(sp.uniforms.radius, radius / 100.0);
    blit(velocity.write.fbo);
    velocity.swap();

    gl.viewport(0, 0, dyeW, dyeH);
    gl.uniform1i(sp.uniforms.uTarget, density.read.attach(0));
    gl.uniform3f(sp.uniforms.color, color[0], color[1], color[2]);
    blit(density.write.fbo);
    density.swap();
  }

  // one palette colour as a dye amount
  const dye = (i, amount) => [0, 1, 2].map((n) => (n === i ? amount : 0));
  const rand = (a, b) => a + Math.random() * (b - a);
  function burst(amount) {
    for (let i = 0; i < amount; i++) splat(Math.random(), Math.random(), rand(-700, 700), rand(-700, 700), dye(i % 3, 1.6), 4);
  }
  // The background moves by itself: three slow streams wander over the page, each pouring one palette colour along its path.
  // While a meeting is recorded they run faster and fuller with the sound.
  let clock = rand(0, 100);
  const paths = [[0.31, 0.23, 0], [0.19, 0.37, 2.1], [0.27, 0.17, 4.2]];
  const at = ([fx, fy, p], t) => [0.5 + 0.46 * Math.sin(t * fx + p), 0.5 + 0.44 * Math.cos(t * fy + p * 1.7)];
  function streams(dt) {
    const flow = level.flow * (1 + energy * 1.6);
    if (!flow) return;
    const before = clock;
    clock += dt * flow;
    paths.forEach((path, i) => {
      const [x0, y0] = at(path, before), [x, y] = at(path, clock);
      const wob = Math.sin(clock * 1.9 + i * 2) * 40 * flow;
      splat(x, y, (x - x0) * 14000 + wob, (y - y0) * 14000 - wob, dye(i, dt * (1.7 + energy * 1.2)), 3 + energy * 1.5);
    });
  }

  // ---- start: any failure above this point means "no fluid", never a half-built page ----
  try {
    setupContext();
    setupPrograms();
  } catch (e) {
    try { console.warn('[Debrief] background', e); } catch {}
    releaseGL();
    return null;
  }

  // ---- pointer input: read from the window, because the canvas is behind the page ----
  // The original's logic: the last move since the previous frame becomes one splat along the movement. Index 0 is the mouse,
  // the rest are touches. A pointer's first move only sets its position, so there is no streak from wherever it last was.
  const pointers = [];
  for (let i = 0; i < 6; i++) pointers.push({ x: 0, y: 0, dx: 0, dy: 0, down: false, moved: false, color: dye(i % 3, 0.3) });
  let lastColorChange = 0, turn = 0;
  let reduced = false;

  const moveTo = (p, x, y, gain) => {
    if (!p.down) { p.down = true; p.x = x; p.y = y; return; }
    p.dx = (x - p.x) * gain;
    p.dy = (y - p.y) * gain;
    p.x = x; p.y = y;
    p.moved = true;
  };
  // for `cursorOnly`: when the pointer last moved; the ink is gone INK_MS later
  const INK_MS = 600;
  let movedAt = 0, inked = false;
  const clearDye = () => {
    if (!density) return;
    for (const f of [density.read, density.write, velocity.read, velocity.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.clear(gl.COLOR_BUFFER_BIT); }
    inked = false;
  };
  const track = () => { movedAt = performance.now(); };
  // the ink goes right round the colour wheel every few seconds, so a trail runs through all of them
  const ink = (now, amount) => {
    const hue = (now / 2400) % 1;
    return [0, 4, 2].map((o) => clamp(Math.abs(((hue * 6 + o) % 6) - 3) - 1, 0, 1) * amount);
  };
  // from where the last blob went to where the pointer is now, as a row of blobs: a trail, not dots, however many moves a frame saw
  const trail = (p, w, h, now) => {
    const x0 = inked && p.lx !== undefined && now - p.at < 200 ? p.lx : p.x - p.dx / 5;
    const y0 = x0 === p.lx ? p.ly : p.y - p.dy / 5;
    const mx = p.x - x0, my = p.y - y0;
    const n = Math.min(16, Math.max(1, Math.ceil(Math.hypot(mx, my) / 18)));
    for (let k = 1; k <= n; k++) {
      splat((x0 + (mx * k) / n) / w, (y0 + (my * k) / n) / h, (mx * 1) / n, (my * 1) / n, ink(now - (n - k) * 8, 1.3 / Math.max(1, Math.sqrt(n / 2))), 0.32);
    }
    p.lx = p.x; p.ly = p.y; p.at = now;
    inked = true;
  };
  const onMouseMove = (e) => {
    if (still() || doc.hidden || lost || destroyed) return;
    track();
    moveTo(pointers[0], e.clientX, e.clientY, 5.0);
  };
  const onMouseLeave = () => { pointers[0].down = false; };
  const onTouch = (e) => {
    if (still() || doc.hidden || lost || destroyed) return;
    const t = e.touches;
    for (let i = 0; i < t.length && i < pointers.length - 1; i++) {
      track();
      moveTo(pointers[i + 1], t[i].clientX, t[i].clientY, 8.0);
    }
  };
  const onTouchEnd = (e) => {
    const t = e.touches;
    for (let i = t.length; i < pointers.length - 1; i++) pointers[i + 1].down = false;
  };

  // a click sends a small ring outwards
  const onDown = (e) => {
    if (level.cursorOnly || still() || doc.hidden || lost || destroyed) return;
    const x = e.clientX / Math.max(1, win.innerWidth), y = e.clientY / Math.max(1, win.innerHeight);
    for (let i = 0; i < 6; i++) splat(x, y, Math.cos(i * 1.047) * 420, Math.sin(i * 1.047) * 420, dye(turn, 0.12), 0.35);
  };

  const applyInput = (now) => {
    const w = Math.max(1, win.innerWidth), h = Math.max(1, win.innerHeight);
    for (const p of pointers) {
      if (p.moved) { if (level.cursorOnly) trail(p, w, h, now); else splat(p.x / w, p.y / h, p.dx, p.dy, p.color); p.moved = false; }
    }
    if (lastColorChange + 700 < now) { // the pointer's trail goes through the palette
      lastColorChange = now;
      turn = (turn + 1) % 3;
      for (const p of pointers) p.color = dye(turn, 0.3);
    }
  };

  // ---- size: the canvas is drawn at k x the window size; k comes from the quality governor (a slow GPU draws fewer pixels) ----
  const gov = makeGovernor();
  const resize = () => {
    if (destroyed || lost) return;
    const k = Math.min(win.devicePixelRatio || 1, 1) * gov.quality;
    const w = Math.max(2, Math.round(win.innerWidth * k)), h = Math.max(2, Math.round(win.innerHeight * k));
    if (w === W && h === H) return;
    W = w; H = h;
    canvas.width = W; canvas.height = H; // this clears the buffer, so draw again at once
    initFramebuffers();
    render();
  };

  // ---- loop: ~30 fps, paused while the tab is hidden, one still frame under reduced motion ----
  // half the frames while another window has the focus: a meeting is usually on, and it needs the computer more
  const frameMs = () => (doc.hasFocus() ? FRAME_MS - 3 : 64);
  let told = false;
  let raf = 0, last = 0, lastRaf = 0, settled = false;
  const reduceMq = win.matchMedia('(prefers-reduced-motion: reduce)');
  reduced = reduceMq.matches;
  const still = () => reduced || !level.flow;

  function tick(now) {
    raf = 0;
    if (destroyed || lost) return;
    if (lastRaf && gov.raf(now - lastRaf, now)) resize(); // quality steps back up (with a cooldown, see makeGovernor)
    lastRaf = now;
    if (level.cursorOnly && now - movedAt > INK_MS) { // the ink has faded: wipe what is left of it and rest
      last = 0;
      if (inked) { clearDye(); render(); }
    }
    else if (now - last >= frameMs()) {
      const gap = last ? now - last : frameMs();
      last = now;
      try {
        const dt = Math.min(gap / 1000, DT_MAX);
        applyInput(now);
        if (!level.cursorOnly) streams(dt);
        step(dt, level.cursorOnly ? dt * 30 : 1); // ink fades by the clock, also when fewer frames are drawn
        render();
        if (frameMs() <= FRAME_MS && gov.drawn(gap, now)) resize();
        if (gov.stuck && !told) { told = true; opts.onSlow?.(); }
      } catch (e) { // never leave a frozen frame behind: hand the page back and let the caller decide
        try { console.warn('[Debrief] background', e); } catch {}
        api.destroy();
        if (opts.onLost) opts.onLost();
        return;
      }
    }
    raf = win.requestAnimationFrame(tick);
  }
  const start = () => { if (!raf && !destroyed && !lost && !doc.hidden && !still()) raf = win.requestAnimationFrame(tick); };
  const stop = () => { if (raf) { win.cancelAnimationFrame(raf); raf = 0; } last = 0; lastRaf = 0; };

  // Reduced motion: let the fluid develop for a moment, draw one frame, and stay still.
  const settle = () => {
    if (destroyed || lost) return;
    if (level.cursorOnly) clearDye();
    else { burst(9); for (let i = 0; i < STATIC_STEPS; i++) step(0.0166); }
    render();
    settled = true;
  };

  const onVis = () => {
    if (doc.hidden) stop();
    else if (still()) { if (settled) render(); else settle(); }
    else start();
  };
  const onMotion = () => {
    reduced = reduceMq.matches;
    if (still()) {
      stop();
      for (const p of pointers) { p.down = false; p.moved = false; }
      settled = false;
      if (!doc.hidden) settle();
    } else start();
  };
  let resizeT = 0;
  const onWinResize = () => { win.clearTimeout(resizeT); resizeT = win.setTimeout(() => { resizeT = 0; if (!destroyed && !lost) resize(); }, 150); };

  let api = null;
  // no preventDefault: the context stays gone, and the caller puts the page back as it was
  const onLost = () => { lost = true; if (api) api.destroy(); if (opts.onLost) opts.onLost(); };
  const root = doc.documentElement;
  api = {
    canvas,
    setPalette(p) {
      palette = p;
      if (!destroyed && !lost && !raf) { try { render(); } catch {} } // a still picture takes the new colours at once
    },
    setLevel(v) {
      const was = !!level.cursorOnly;
      level = { ...v };
      if (!destroyed && !lost && was !== !!level.cursorOnly) { if (level.cursorOnly) clearDye(); else burst(7); render(); }
      onMotion();
    },
    setEnergy(v) { energy = clamp(+v || 0, 0, 1); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stop();
      win.removeEventListener('mousemove', onMouseMove);
      win.removeEventListener('pointerdown', onDown);
      win.removeEventListener('touchmove', onTouch);
      win.removeEventListener('touchstart', onTouch);
      win.removeEventListener('touchend', onTouchEnd);
      win.removeEventListener('touchcancel', onTouchEnd);
      root.removeEventListener('mouseleave', onMouseLeave);
      win.removeEventListener('resize', onWinResize);
      win.clearTimeout(resizeT);
      doc.removeEventListener('visibilitychange', onVis);
      reduceMq.removeEventListener('change', onMotion);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.remove();
      releaseGL();
    },
  };

  win.addEventListener('mousemove', onMouseMove, { passive: true });
  win.addEventListener('pointerdown', onDown, { passive: true });
  win.addEventListener('touchmove', onTouch, { passive: true });
  win.addEventListener('touchstart', onTouch, { passive: true });
  win.addEventListener('touchend', onTouchEnd, { passive: true });
  win.addEventListener('touchcancel', onTouchEnd, { passive: true });
  root.addEventListener('mouseleave', onMouseLeave);
  win.addEventListener('resize', onWinResize);
  doc.addEventListener('visibilitychange', onVis);
  reduceMq.addEventListener('change', onMotion);
  canvas.addEventListener('webglcontextlost', onLost);

  doc.body.appendChild(canvas); // inside the page, so the glass can see it and bend it
  try {
    resize();
    if (still()) { if (!doc.hidden) settle(); }
    else { if (!level.cursorOnly) { burst(7); for (let i = 0; i < 24; i++) { streams(0.0166); step(0.0166); } } render(); start(); }
  } catch (e) {
    try { console.warn('[Debrief] background', e); } catch {}
    api.destroy();
    return null;
  }

  return api;
}
