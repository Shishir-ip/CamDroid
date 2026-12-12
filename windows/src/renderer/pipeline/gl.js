// Single-pass WebGL2 uber-shader: orientation + face-zoom / manual crop +
// full color suite + curves + LUT + sharpness + masked background blur/replace +
// vignette/grain + split compare. Output readback is zero-copy via an FBO pass.
import { pipeline, cropRegion, effRotate } from '../store.js';

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uFrame;
uniform sampler2D uMask;
uniform sampler2D uBg;
uniform highp sampler3D uLut;
uniform vec2 uFit;
uniform vec2 uCropCenter;
uniform vec2 uCropScale;
uniform float uMirror;
uniform int uRotate;
uniform vec2 uTexel;
uniform float uAspect;
uniform float uFillBlur;
uniform vec2 uContain;
uniform vec2 uCropAbs;

uniform float uExposure, uBrightness, uContrast;
uniform float uHighlights, uShadows, uWhites, uBlacks;
uniform float uTemp, uTint, uHue, uSaturation, uVibrance, uGamma, uSharp;
uniform float uBlurOn, uVignette, uGrain, uTime, uBypass;
uniform vec2 uBlurRad;
uniform float uFlipY;

uniform float uBgOn, uBgHas;
uniform vec2 uBgFit;
uniform float uSplit;
uniform float uSkinProtect, uLowLight;
uniform vec3 uLift, uGammaC, uGain;
uniform float uLutOn, uLutSize;

vec2 mapUv(vec2 uv) {
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  vec2 p = uv - 0.5;
  if (uRotate == 1) p = vec2(-p.y, p.x);
  else if (uRotate == 2) p = -p;
  else if (uRotate == 3) p = vec2(p.y, -p.x);
  uv = p * uFit + 0.5;
  uv = (uv - 0.5) * uCropScale + uCropCenter;
  return uv;
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

vec3 hueShift(vec3 c, float a) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float i = dot(c, vec3(0.596, -0.274, -0.322));
  float q = dot(c, vec3(0.211, -0.523, 0.312));
  float ca = cos(a), sa = sin(a);
  float i2 = i * ca - q * sa;
  float q2 = i * sa + q * ca;
  return vec3(y + 0.956 * i2 + 0.621 * q2,
              y - 0.272 * i2 - 0.647 * q2,
              y - 1.106 * i2 + 1.703 * q2);
}

vec3 blurSample(vec2 uv) {
  vec2 r = uBlurRad;
  vec3 b = texture(uFrame, uv).rgb * 4.0;
  b += texture(uFrame, uv + vec2( r.x, 0.0)).rgb * 2.0;
  b += texture(uFrame, uv + vec2(-r.x, 0.0)).rgb * 2.0;
  b += texture(uFrame, uv + vec2(0.0,  r.y)).rgb * 2.0;
  b += texture(uFrame, uv + vec2(0.0, -r.y)).rgb * 2.0;
  b += texture(uFrame, uv + vec2( r.x,  r.y)).rgb;
  b += texture(uFrame, uv + vec2(-r.x,  r.y)).rgb;
  b += texture(uFrame, uv + vec2( r.x, -r.y)).rgb;
  b += texture(uFrame, uv + vec2(-r.x, -r.y)).rgb;
  b += texture(uFrame, uv + vec2( r.x * 2.0, 0.0)).rgb;
  b += texture(uFrame, uv + vec2(-r.x * 2.0, 0.0)).rgb;
  b += texture(uFrame, uv + vec2(0.0,  r.y * 2.0)).rgb;
  b += texture(uFrame, uv + vec2(0.0, -r.y * 2.0)).rgb;
  return b / 20.0;
}

// Wide two-ring blur for the blurred bars in "blur fill" mode.
vec3 fillBlur(vec2 uv) {
  vec2 r = 34.0 * uTexel;
  vec3 b = texture(uFrame, uv).rgb * 2.0;
  b += texture(uFrame, uv + vec2( r.x, 0.0)).rgb;
  b += texture(uFrame, uv + vec2(-r.x, 0.0)).rgb;
  b += texture(uFrame, uv + vec2(0.0,  r.y)).rgb;
  b += texture(uFrame, uv + vec2(0.0, -r.y)).rgb;
  b += texture(uFrame, uv + vec2( r.x,  r.y)).rgb;
  b += texture(uFrame, uv + vec2(-r.x,  r.y)).rgb;
  b += texture(uFrame, uv + vec2( r.x, -r.y)).rgb;
  b += texture(uFrame, uv + vec2(-r.x, -r.y)).rgb;
  vec2 r2 = r * 2.2;
  b += texture(uFrame, uv + vec2( r2.x, 0.0)).rgb * 0.5;
  b += texture(uFrame, uv + vec2(-r2.x, 0.0)).rgb * 0.5;
  b += texture(uFrame, uv + vec2(0.0,  r2.y)).rgb * 0.5;
  b += texture(uFrame, uv + vec2(0.0, -r2.y)).rgb * 0.5;
  b += texture(uFrame, uv + vec2( r2.x,  r2.y)).rgb * 0.5;
  b += texture(uFrame, uv + vec2(-r2.x,  r2.y)).rgb * 0.5;
  b += texture(uFrame, uv + vec2( r2.x, -r2.y)).rgb * 0.5;
  b += texture(uFrame, uv + vec2(-r2.x, -r2.y)).rgb * 0.5;
  return b / 14.0;
}

// Cheap 3x3 box for low-light denoise.
vec3 box3(vec2 uv) {
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++)
      s += texture(uFrame, uv + vec2(float(x) * uTexel.x, float(y) * uTexel.y)).rgb;
  return s / 9.0;
}

float skinMask(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float cb = 0.5 + (-0.169 * c.r - 0.331 * c.g + 0.5 * c.b);
  float cr = 0.5 + (0.5 * c.r - 0.419 * c.g - 0.081 * c.b);
  float m = smoothstep(0.30, 0.36, cb) * (1.0 - smoothstep(0.46, 0.52, cb))
          * smoothstep(0.52, 0.56, cr) * (1.0 - smoothstep(0.66, 0.72, cr));
  return m * smoothstep(0.12, 0.3, y);
}

void main() {
  vec2 uv = mapUv(vUv);
  bool fillBg = false;
  // Blur fill: the full feed sits undistorted in the middle; the bars show a
  // heavily blurred, stretched copy of the frame instead of black or squeeze.
  if (uFillBlur > 0.5) {
    vec2 p = vUv - 0.5;
    if (abs(p.x) <= uContain.x * 0.5 && abs(p.y) <= uContain.y * 0.5) {
      vec2 q = p / uContain;
      if (uMirror > 0.5) q.x = -q.x;
      if (uRotate == 1) q = vec2(-q.y, q.x);
      else if (uRotate == 2) q = -q;
      else if (uRotate == 3) q = vec2(q.y, -q.x);
      uv = q * uCropAbs + uCropCenter;
    } else {
      fillBg = true;
    }
  }
  if (uFlipY > 0.5) uv.y = 1.0 - uv.y;
  vec3 c = fillBg ? fillBlur(uv) : texture(uFrame, uv).rgb;

  // Split compare: left of the divider shows the untouched original.
  if (uSplit > 0.0 && vUv.x < uSplit) {
    outColor = vec4(c, 1.0);
    return;
  }
  if (uBypass > 0.5) {
    outColor = vec4(c, 1.0);
    return;
  }

  // --- low-light: denoise dark areas + gentle lift
  if (uLowLight > 0.001) {
    float dark = 1.0 - smoothstep(0.0, 0.45, luma(c));
    c = mix(c, box3(uv), uLowLight * dark * 0.7);
    c += uLowLight * dark * 0.06;
  }

  // --- exposure / white balance
  c *= pow(2.0, uExposure);
  c.r += uTemp * 0.12;
  c.b -= uTemp * 0.12;
  c.g += uTint * 0.10;

  // --- tone
  float l = luma(c);
  c = (c - 0.5) * (1.0 + uContrast) + 0.5;
  c += uShadows * (1.0 - smoothstep(0.0, 0.5, l)) * 0.55;
  c -= uHighlights * smoothstep(0.5, 1.0, l) * 0.55;
  c += uWhites * smoothstep(0.72, 1.0, l) * 0.4;
  c -= uBlacks * (1.0 - smoothstep(0.0, 0.28, l)) * 0.4;
  c += uBrightness * 0.5;

  // --- color (skin-tone protection reduces vibrance/sat on skin)
  l = luma(c);
  float skin = skinMask(c) * uSkinProtect;
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float vib = uVibrance * (1.0 - skin);
  float satAmt = uSaturation * (1.0 - skin * 0.7);
  c = mix(vec3(l), c, 1.0 + vib * (1.0 - sat));
  c = mix(vec3(l), c, 1.0 + satAmt);
  if (abs(uHue) > 0.001) c = hueShift(c, uHue);
  c = clamp(c, 0.0, 1.0);
  c = pow(c, vec3(1.0 / max(uGamma, 0.05)));

  // --- per-channel lift / gamma / gain (curves)
  c = clamp(c + uLift * (1.0 - c), 0.0, 1.0);
  c = pow(c, 1.0 / max(uGammaC, vec3(0.05)));
  c = c * uGain;

  // --- sharpness (unsharp mask)
  if (uSharp > 0.001) {
    vec3 n = (texture(uFrame, uv + vec2(uTexel.x, 0.0)).rgb
            + texture(uFrame, uv - vec2(uTexel.x, 0.0)).rgb
            + texture(uFrame, uv + vec2(0.0, uTexel.y)).rgb
            + texture(uFrame, uv - vec2(0.0, uTexel.y)).rgb) * 0.25;
    c += (c - n) * uSharp * 2.2;
  }

  // --- background blur / replace (person mask)
  if (uBlurOn > 0.5) {
    float m = texture(uMask, uv).r;
    float person = smoothstep(0.30, 0.70, m);
    if (uBgOn > 0.5 && uBgHas > 0.5) {
      vec2 bgUv = (vUv - 0.5) * uBgFit + 0.5;
      vec3 bg = texture(uBg, bgUv).rgb;
      c = mix(bg, c, person);
    } else {
      vec3 blurred = blurSample(uv);
      c = mix(blurred, c, person);
    }
  }

  // --- LUT (applied to the graded image)
  if (uLutOn > 0.5) {
    float h = 0.5 / uLutSize;
    vec3 coord = clamp(c, 0.0, 1.0) * (1.0 - 1.0 / uLutSize) + h;
    c = texture(uLut, coord).rgb;
  }

  // --- vignette / grain
  if (uVignette > 0.001) {
    float d = length((vUv - 0.5) * vec2(uAspect, 1.0));
    c *= 1.0 - uVignette * smoothstep(0.35, 1.0, d);
  }
  if (uGrain > 0.001) {
    float g = fract(sin(dot(gl_FragCoord.xy + mod(uTime, 10.0) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
    c += (g - 0.5) * uGrain * 0.16;
  }

  c = clamp(c, 0.0, 1.0);
  // divider line for split compare
  if (uSplit > 0.0 && abs(vUv.x - uSplit) < 0.0015) c = vec3(1.0);
  outColor = vec4(c, 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class GlPipeline {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Link: ' + gl.getProgramInfoLog(prog));
    }
    gl.useProgram(prog);
    this.prog = prog;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.u = {};
    const names = [
      'uFrame', 'uMask', 'uBg', 'uLut', 'uFit', 'uCropCenter', 'uCropScale', 'uMirror', 'uRotate',
      'uTexel', 'uAspect', 'uExposure', 'uBrightness', 'uContrast', 'uHighlights',
      'uShadows', 'uWhites', 'uBlacks', 'uTemp', 'uTint', 'uHue', 'uSaturation',
      'uVibrance', 'uGamma', 'uSharp', 'uBlurOn', 'uVignette', 'uGrain', 'uTime',
      'uBypass', 'uBlurRad', 'uFlipY', 'uBgOn', 'uBgHas', 'uBgFit', 'uSplit',
      'uSkinProtect', 'uLowLight', 'uLift', 'uGammaC', 'uGain', 'uLutOn', 'uLutSize',
      'uFillBlur', 'uContain', 'uCropAbs'
    ];
    for (const n of names) this.u[n] = gl.getUniformLocation(prog, n);

    this.frameTex = this.makeTexture();
    this.maskTex = this.makeTexture();
    this.bgTex = this.makeTexture();
    this.lutTex = gl.createTexture();
    gl.uniform1i(this.u.uFrame, 0);
    gl.uniform1i(this.u.uMask, 1);
    gl.uniform1i(this.u.uBg, 2);
    gl.uniform1i(this.u.uLut, 3);

    this.srcW = 0;
    this.srcH = 0;
    this.bgW = 0;
    this.bgH = 0;
    this.hasFrame = false;
    this.hasMask = false;
    this.hasBg = false;
    this.readFlip = false;
    this.startTime = performance.now();
    this.outFbo = null;
    this.outTex = null;
    this.outW = 0;
    this.outH = 0;
    this.smallFbo = null;
    this.smallTex = null;
    this._readBuf = null;
    gl.clearColor(0.086, 0.086, 0.102, 1);
  }

  makeTexture() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return tex;
  }

  setFrame(bitmap) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frameTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    this.srcW = bitmap.width;
    this.srcH = bitmap.height;
    this.hasFrame = true;
  }

  setMask(bytes, w, h) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    this.hasMask = true;
  }

  setBg(bitmap) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    this.bgW = bitmap.width;
    this.bgH = bitmap.height;
    this.hasBg = true;
  }

  clearBg() { this.hasBg = false; }

  /** Upload a .cube LUT as a 3D texture (RGB float). */
  setLut(data, size) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, size, size, size, 0, gl.RGB, gl.FLOAT, data);
    this.lutSize = size;
  }

  /** Set all uniforms for the current pipeline state. flip=true renders upright for display. */
  _setUniforms(flip) {
    const gl = this.gl;
    const { adj, fx } = pipeline;
    const cw = flip ? this.canvas.width : this.outW;
    const ch = flip ? this.canvas.height : this.outH;
    const rot = effRotate(fx);
    const region = fx.cropOn ? cropRegion(this.srcW, this.srcH, fx) : null;
    const contentW = region ? region.w : this.srcW;
    const contentH = region ? region.h : this.srcH;
    const contentAspect = contentW / contentH;
    const dispAspect = cw / ch;
    // Cover-fit computed in the (rotated) source frame: the sampled region
    // always matches the canvas aspect, so the image is cropped to fill —
    // never stretched/squeezed. (The old contain-in-UV fit squeezed.)
    const dispSrc = rot % 2 === 1 ? ch / cw : cw / ch;
    const fitX = Math.min(1, dispSrc / contentAspect);
    const fitY = Math.min(1, contentAspect / dispSrc);

    let scaleX = 1, scaleY = 1, cx = 0.5, cy = 0.5;
    if (fx.cropOn) {
      const r = region;
      scaleX = (r.w / this.srcW) / Math.max(fitX, 1e-6);
      scaleY = (r.h / this.srcH) / Math.max(fitY, 1e-6);
      cx = r.cx; cy = r.cy;
      pipeline.faceScale = 1;
      pipeline.faceCenter[0] = cx;
      pipeline.faceCenter[1] = cy;
    } else {
      let targetScale = 1;
      let targetCx = 0.5;
      let targetCy = 0.5;
      if (fx.faceZoom && pipeline.faceTarget) {
        targetScale = 1 / Math.max(1, fx.faceZoomLevel);
        const p = (fx.headroom ?? 30) / 100; // face position from top
        targetCx = pipeline.faceTarget[0];
        targetCy = pipeline.faceTarget[1] + targetScale * (p - 0.5);
        const half = targetScale / 2;
        targetCx = Math.min(1 - half, Math.max(half, targetCx));
        targetCy = Math.min(1 - half, Math.max(half, targetCy));
      }
      const k = 0.03 + (1 - fx.faceSmooth / 100) * 0.28;
      pipeline.faceScale += (targetScale - pipeline.faceScale) * k;
      pipeline.faceCenter[0] += (targetCx - pipeline.faceCenter[0]) * k;
      pipeline.faceCenter[1] += (targetCy - pipeline.faceCenter[1]) * k;
      scaleX = pipeline.faceScale;
      scaleY = pipeline.faceScale;
      cx = pipeline.faceCenter[0];
      cy = pipeline.faceCenter[1];
    }

    const blurPx = (fx.blurAmount / 100) * 26;
    const bgMode = fx.bgMode || (fx.blurBg ? 'blur' : 'off');
    const bgActive = bgMode !== 'off' && this.hasMask;
    const u = this.u;
    gl.uniform2f(u.uFit, fitX, fitY);
    gl.uniform2f(u.uCropCenter, cx, cy);
    gl.uniform2f(u.uCropScale, scaleX, scaleY);
    // Blur-fill geometry: contain rect of the (rotated) content in canvas space,
    // plus the absolute crop scale used inside that rect.
    const effDispAspect = rot % 2 === 1 ? contentH / contentW : contentW / contentH;
    const containX = Math.min(1, effDispAspect / dispAspect);
    const containY = Math.min(1, dispAspect / effDispAspect);
    gl.uniform1f(u.uFillBlur, fx.fitMode === 'blur' ? 1 : 0);
    gl.uniform2f(u.uContain, containX, containY);
    gl.uniform2f(u.uCropAbs, scaleX * fitX, scaleY * fitY);
    gl.uniform1f(u.uMirror, fx.mirror ? 1 : 0);
    gl.uniform1i(u.uRotate, rot);
    gl.uniform2f(u.uTexel, 1 / this.srcW, 1 / this.srcH);
    gl.uniform1f(u.uAspect, dispAspect);
    gl.uniform1f(u.uExposure, adj.exposure);
    gl.uniform1f(u.uBrightness, adj.brightness);
    gl.uniform1f(u.uContrast, adj.contrast);
    gl.uniform1f(u.uHighlights, adj.highlights);
    gl.uniform1f(u.uShadows, adj.shadows);
    gl.uniform1f(u.uWhites, adj.whites);
    gl.uniform1f(u.uBlacks, adj.blacks);
    gl.uniform1f(u.uTemp, adj.temperature);
    gl.uniform1f(u.uTint, adj.tint);
    gl.uniform1f(u.uHue, (adj.hue * Math.PI) / 180);
    gl.uniform1f(u.uSaturation, adj.saturation);
    gl.uniform1f(u.uVibrance, adj.vibrance);
    gl.uniform1f(u.uGamma, adj.gamma);
    gl.uniform1f(u.uSharp, adj.sharpness);
    gl.uniform1f(u.uBlurOn, bgActive ? 1 : 0);
    gl.uniform2f(u.uBlurRad, blurPx / this.srcW, blurPx / this.srcH);
    gl.uniform1f(u.uBgOn, bgMode === 'image' ? 1 : 0);
    gl.uniform1f(u.uBgHas, this.hasBg ? 1 : 0);
    // cover-fit the background image to the output aspect
    if (this.hasBg && this.bgW) {
      const ba = this.bgW / this.bgH;
      const da = dispAspect;
      const bx = ba > da ? da / ba : 1;
      const by = ba > da ? 1 : ba / da;
      gl.uniform2f(u.uBgFit, bx, by);
    } else {
      gl.uniform2f(u.uBgFit, 1, 1);
    }
    gl.uniform1f(u.uSplit, pipeline.splitCompare ? pipeline.splitPos : 0);
    gl.uniform1f(u.uSkinProtect, adj.skinProtect || 0);
    gl.uniform1f(u.uLowLight, adj.lowLight || 0);
    gl.uniform3f(u.uLift, adj.liftR || 0, adj.liftG || 0, adj.liftB || 0);
    gl.uniform3f(u.uGammaC, adj.gammaR || 1, adj.gammaG || 1, adj.gammaB || 1);
    gl.uniform3f(u.uGain, adj.gainR || 1, adj.gainG || 1, adj.gainB || 1);
    gl.uniform1f(u.uLutOn, pipeline.lutOn && pipeline.lut ? 1 : 0);
    gl.uniform1f(u.uLutSize, this.lutSize || 33);
    gl.uniform1f(u.uVignette, fx.vignette);
    gl.uniform1f(u.uGrain, fx.grain);
    gl.uniform1f(u.uTime, (performance.now() - this.startTime) / 1000);
    gl.uniform1f(u.uBypass, pipeline.bypass ? 1 : 0);
    gl.uniform1f(u.uFlipY, flip ? 1 : 0);
  }

  _bindTextures() {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frameTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
  }

  /** Display pass — upright on the canvas. */
  render() {
    const gl = this.gl;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (!this.hasFrame || cw === 0 || ch === 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(this.prog);
    this._bindTextures();
    this._setUniforms(true);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _ensureOutput(w, h) {
    const gl = this.gl;
    if (this.outFbo && this.outW === w && this.outH === h) return;
    if (this.outFbo) { gl.deleteFramebuffer(this.outFbo); gl.deleteTexture(this.outTex); }
    this.outW = w; this.outH = h;
    this.outTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.outTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.outFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.outTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this._readBuf = new Uint8Array(w * h * 4);
  }

  /**
   * Zero-copy output readback for the virtual camera. Renders a non-flipped pass
   * into an FBO so the bottom-up readPixels result is already top-down upright —
   * no per-frame CPU flip copy. Returns a Uint8Array (RGBA, top-down).
   */
  renderToOutput(w, h) {
    const gl = this.gl;
    if (!this.hasFrame) return null;
    this._ensureOutput(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    this._bindTextures();
    this._setUniforms(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this._readBuf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this._readBuf;
  }

  /** Downsampled bypass sample for histogram / waveform scopes (96x54). */
  sampleSmall() {
    const gl = this.gl;
    if (!this.hasFrame) return null;
    const w = 96, h = 54;
    if (!this.smallFbo) {
      this.smallTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.smallTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.smallFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.smallFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.smallTex, 0);
      this._smallBuf = new Uint8Array(w * h * 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.smallFbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    this._bindTextures();
    this._setUniforms(true);
    // Scopes sample the RAW frame: neutralize fit/crop/rotate/mirror, bypass grading.
    const u = this.u;
    gl.uniform2f(u.uFit, 1, 1);
    gl.uniform2f(u.uCropScale, 1, 1);
    gl.uniform2f(u.uCropCenter, 0.5, 0.5);
    gl.uniform1i(u.uRotate, 0);
    gl.uniform1f(u.uMirror, 0);
    gl.uniform1f(u.uBypass, 1);
    gl.uniform1f(u.uSplit, 0);
    gl.uniform1f(u.uFillBlur, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this._smallBuf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { data: this._smallBuf, w, h };
  }
}