/* Draws solid bars and a transparent surface with WebGL 2. The plot fills the box x, y in [-1, 1], z in [0, TALL].
   Scene(canvas) -> { set(bars, surface), draw(camera, look), project, pick }. Text is drawn by the page on a second canvas. */
(function (root) {
'use strict';
const TALL = 1.5, FAR = 6.5, rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const BV = `#version 300 es
in vec3 p; in vec3 n; in vec3 c; in vec2 q; in float id; uniform mat4 M; uniform float sel; uniform vec3 light; out vec3 col; out vec2 uv; flat out float on;
void main(){ gl_Position = M * vec4(p, 1.); float d = max(dot(n, light), 0.); on = abs(id - sel) < .5 ? 1. : 0.; col = c * (id < -.5 ? 1. : .6 + .48 * d); uv = q; }`;
const BF = `#version 300 es
precision highp float; in vec3 col; in vec2 uv; flat in float on; out vec4 o;
void main(){ vec3 k = mix(col, vec3(1., .83, .36), on * .75); if (uv.x > -.5) { vec2 e = min(uv, 1. - uv) / max(fwidth(uv), 1e-5); k = mix(k * .62, k, smoothstep(.3, 1.3, min(e.x, e.y))); } o = vec4(k, 1.); }`;
const SV = `#version 300 es
in vec3 p; in vec3 n; uniform mat4 M; uniform vec3 eye; out vec3 N; out vec3 V; out vec3 P;
void main(){ gl_Position = M * vec4(p, 1.); N = n; V = eye - p; P = p; }`;
const SF = `#version 300 es
precision highp float; in vec3 N; in vec3 V; in vec3 P; uniform float a; uniform float part; uniform float top; uniform vec3 lev; uniform vec3 light; uniform vec3 tint; out vec4 o;
float ln(float v, float w){ return 1. - smoothstep(w - .6, w + .6, abs(v) / max(fwidth(v), 1e-6)); }
void main(){ float t = P.z / top; if (t < .002) discard; float edge = smoothstep(.002, .02, t);
 vec3 n = normalize(N), v = normalize(V); if (dot(n, v) < 0.) n = -n; float d = max(dot(n, light), 0.), rim = pow(1. - abs(dot(n, v)), 2.), sh = pow(max(dot(reflect(-light, n), v), 0.), 24.);
 vec2 g = abs(fract(P.xy * 10. + .5) - .5) / max(fwidth(P.xy * 10.), vec2(1e-5)); float mesh = 1. - smoothstep(.2, 1.1, min(g.x, g.y));
 float ring = max(max(ln(P.z - lev.x, 1.1), ln(P.z - lev.y, 1.1)), ln(P.z - lev.z, 1.1));
 vec3 c = tint * (.72 + .5 * d) + sh * .35; float A = a * (.85 + .5 * rim); c = mix(c, tint * .55, mesh * .55); A = mix(A, min(1., A + .16), mesh); c = mix(c, tint * .3, ring); A = mix(A, .95, ring); A *= edge * part; o = vec4(c * A, A); }`;
const LV = `#version 300 es
in vec3 p; uniform mat4 M; void main(){ gl_Position = M * vec4(p, 1.); }`, LF = `#version 300 es
precision highp float; uniform vec4 k; out vec4 o; void main(){ o = vec4(k.rgb * k.a, k.a); }`;

function Scene(cv) {
  let gl, prog = {}, buf = {}, bars = [], S = null, nb = 0, order = null, cam = null;
  function start() {
    gl = cv.getContext('webgl2', { antialias: true, alpha: false }); if (!gl) return false;
    const make = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.linkProgram(p); return p; };
    prog = { bar: make(BV, BF), surf: make(SV, SF), line: make(LV, LF) }; for (const k of ['bar', 'floor', 'surf', 'index', 'line']) buf[k] = gl.createBuffer(); return true; }
  const ok = start(); cv.addEventListener('webglcontextlost', e => e.preventDefault()); cv.addEventListener('webglcontextrestored', () => { start(); if (last) { set(...last); if (cam) draw(cam, look); } });
  let last, look;
  const FACE = [[0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  function box(out, b) { const { x0, x1, y0, y1, h, c, id } = b, K = [[[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], [[x1, y0, 0], [x1, y1, 0], [x1, y1, h], [x1, y0, h]], [[x0, y0, 0], [x0, y1, 0], [x0, y1, h], [x0, y0, h]], [[x0, y1, 0], [x1, y1, 0], [x1, y1, h], [x0, y1, h]], [[x0, y0, 0], [x1, y0, 0], [x1, y0, h], [x0, y0, h]]], Q = [[0, 0], [1, 0], [1, 1], [0, 1]]; K.forEach((q, f) => { for (const i of [0, 1, 2, 0, 2, 3]) out.push(...q[i], ...FACE[f], ...c, ...Q[i], id); }); }
  function set(list, surface, floor) { // bars: { x0, x1, y0, y1, h, color, id }; surface: { G, z (heights), levels }; floor: { x, y, colors }
    last = [list, surface, floor]; bars = list; S = surface; if (!ok) return; const v = []; for (const b of list) box(v, { ...b, c: rgb(b.color) }); nb = v.length / 12; gl.bindBuffer(gl.ARRAY_BUFFER, buf.bar); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    const w = [], { x, y, colors } = floor; for (const [i, a, b, c, d] of [[0, x, y, 1, 1], [1, -1, y, x, 1], [2, x, -1, 1, y], [3, -1, -1, x, y]]) for (const [p, q] of [[a, b], [c, b], [c, d], [a, b], [c, d], [a, d]]) w.push(p, q, 0, 0, 0, 1, ...rgb(colors[i]), -1, -1, -1); gl.bindBuffer(gl.ARRAY_BUFFER, buf.floor); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(w), gl.STATIC_DRAW);
    if (S) { const G = S.G, N = G + 1, s = 2 / G, d = new Float32Array(N * N * 6), H = (i, j) => S.z[Math.max(0, Math.min(G, j)) * N + Math.max(0, Math.min(G, i))]; S.top = 1e-9; for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o += 6) { const z = S.z[j * N + i]; S.top = Math.max(S.top, z); d.set([-1 + i * s, -1 + j * s, z, (H(i - 1, j) - H(i + 1, j)) / (2 * s), (H(i, j - 1) - H(i, j + 1)) / (2 * s), 1], o); } gl.bindBuffer(gl.ARRAY_BUFFER, buf.surf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); } order = null; }

  /* ---------- camera: turns round the middle of the box; the size is the same from every side ---------- */
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], MID = [0, 0, TALL / 2];
  function frame(az, el) { const c = Math.cos, s = Math.sin, back = [c(el) * c(az), c(el) * s(az), s(el)]; return { back, right: [-s(az), c(az), 0], up: [-s(el) * c(az), -s(el) * s(az), c(el)] }; }
  function aim({ az, el, zoom }, W, H, pad) {
    const F = frame(az, el); let x = 0, lo = 1e9, hi = -1e9; for (let i = 0; i < 16; i++) { const f = frame(i * Math.PI / 8, el); for (const a of [-1, 1]) for (const b of [-1, 1]) for (const z of [0, TALL]) { const r = [a, b, z - MID[2]], d = FAR - dot(r, f.back), u = dot(r, f.right) / d, v = dot(r, f.up) / d; x = Math.max(x, Math.abs(u)); lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const w = W - pad.l - pad.r, h = H - pad.t - pad.b, k = Math.min(w / (2 * x), h / (hi - lo)) * 1.06 * zoom; cam = { ...F, k, W, H, cx: pad.l + w / 2, cy: pad.t + h / 2 + k * (lo + hi) / 2, eye: F.back.map((b, i) => MID[i] + FAR * b) }; return cam; }
  function project(p) { const r = [p[0], p[1], p[2] - MID[2]], d = FAR - dot(r, cam.back); return [cam.cx + cam.k * dot(r, cam.right) / d, cam.cy - cam.k * dot(r, cam.up) / d, d]; }
  function matrix() { const { k, W, H, cx, cy, right: R, up: U, back: B } = cam, ax = 2 * k / W, ay = 2 * k / H, ox = 2 * cx / W - 1, oy = 1 - 2 * cy / H, n = 2, f = 12, A = (f + n) / (f - n), C = -2 * f * n / (f - n), row = [0, 1, 2].map(i => [ax * R[i] - ox * B[i], ay * U[i] - oy * B[i], -A * B[i], -B[i]]), t = [ox * FAR, oy * FAR, A * FAR + C, FAR]; for (let j = 0; j < 4; j++) t[j] -= row[2][j] * MID[2]; return new Float32Array([...row.flat(), ...t]); }
  function pick(x, y) { // the bar under a place on the screen
    const a = (x - cam.cx) / cam.k, b = (cam.cy - y) / cam.k, D = [0, 1, 2].map(i => a * cam.right[i] + b * cam.up[i] - cam.back[i]), E = cam.eye; let best = null, t = 1e9;
    for (const q of bars) { let n = -1e9, f = 1e9; for (const [i, lo, hi] of [[0, q.x0, q.x1], [1, q.y0, q.y1], [2, 0, Math.max(q.h, 0.004)]]) { const u = (lo - E[i]) / D[i], v = (hi - E[i]) / D[i]; n = Math.max(n, Math.min(u, v)); f = Math.min(f, Math.max(u, v)); } if (n <= f && n < t) { t = n; best = q; } } return best && { bar: best, t }; }
  function pickSurface(x, y) { // the place on the density surface under a place on the screen: [x, y, height]
    if (!S || !cam) return null; const a = (x - cam.cx) / cam.k, b = (cam.cy - y) / cam.k, D = [0, 1, 2].map(i => a * cam.right[i] + b * cam.up[i] - cam.back[i]), E = cam.eye; let n = 0, f = 1e9; for (const [i, lo, hi] of [[0, -1, 1], [1, -1, 1], [2, 0, TALL]]) { const u = (lo - E[i]) / D[i], v = (hi - E[i]) / D[i]; n = Math.max(n, Math.min(u, v)); f = Math.min(f, Math.max(u, v)); } if (!(n < f)) return null;
    const G = S.G, high = (p, q) => { const u = Math.max(0, Math.min(G, (p + 1) / 2 * G)), v = Math.max(0, Math.min(G, (q + 1) / 2 * G)), i = Math.min(G - 1, Math.floor(u)), j = Math.min(G - 1, Math.floor(v)), c = u - i, d = v - j, k = j * (G + 1) + i; return (1 - d) * ((1 - c) * S.z[k] + c * S.z[k + 1]) + d * ((1 - c) * S.z[k + G + 1] + c * S.z[k + G + 2]); };
    for (let s = 0; s <= 400; s++) { const t = n + (f - n) * s / 400, P = E.map((e, i) => e + t * D[i]), h = high(P[0], P[1]); if (P[2] <= h + 1e-6) return h > S.top * 0.002 ? [P[0], P[1], h] : null; } return null; }
  function attr(p, list, stride) { let o = 0; for (const [name, n] of list) { const l = gl.getAttribLocation(p, name); if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride * 4, o * 4); } o += n; } }
  const clear = () => { for (let i = 0; i < 8; i++) gl.disableVertexAttribArray(i); }, U = (p, n) => gl.getUniformLocation(p, n), LAY = [['p', 3], ['n', 3], ['c', 3], ['q', 2], ['id', 1]];
  function draw(c, L) { // L: { W, H, ratio, pad, sel, alpha, tint, grid (3D line pieces) }
    look = L; const w = Math.round(L.W * L.ratio), h = Math.round(L.H * L.ratio); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } aim(c, L.W, L.H, L.pad); cam.az = c.az; cam.el = c.el; cam.zoom = c.zoom; if (!ok) return;
    const M = matrix(), light = (v => { const m = Math.hypot(...v); return v.map(x => x / m); })([0, 1, 2].map(i => cam.back[i] * 0.75 + cam.right[i] * -0.55 + (i === 2 ? 0.95 : 0)));
    gl.viewport(0, 0, w, h); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true); clear();
    let p = prog.bar; gl.useProgram(p); gl.uniformMatrix4fv(U(p, 'M'), false, M); gl.uniform1f(U(p, 'sel'), L.sel ?? -5); gl.uniform3fv(U(p, 'light'), light);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); gl.bindBuffer(gl.ARRAY_BUFFER, buf.floor); attr(p, LAY, 12); gl.drawArrays(gl.TRIANGLES, 0, 24); gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.bar); attr(p, LAY, 12); if (nb) gl.drawArrays(gl.TRIANGLES, 0, nb); clear();
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); p = prog.line; gl.useProgram(p); gl.uniformMatrix4fv(U(p, 'M'), false, M); gl.bindBuffer(gl.ARRAY_BUFFER, buf.line); for (const g of L.grid) { gl.uniform4fv(U(p, 'k'), g.color); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g.at), gl.DYNAMIC_DRAW); attr(p, [['p', 3]], 3); gl.drawArrays(gl.LINES, 0, g.at.length / 3); } clear();
    if (S && L.alpha > 0) { // far cells first, so that the transparent layers mix in the right order
      const G = S.G, N = G + 1, e = cam.eye, key = e.map(x => x.toFixed(2)).join(); if (order !== key) { order = key; const q = Array.from({ length: G * G }, (_, i) => i), far = new Float32Array(G * G); for (let i = 0; i < q.length; i++) far[i] = (-1 + (i % G + .5) * 2 / G - e[0]) ** 2 + (-1 + (Math.floor(i / G) + .5) * 2 / G - e[1]) ** 2; q.sort((a, b) => far[b] - far[a]); const ix = new Uint16Array(G * G * 6); q.forEach((i, o) => { const a = Math.floor(i / G) * N + i % G; ix.set([a, a + 1, a + N + 1, a, a + N + 1, a + N], o * 6); }); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.DYNAMIC_DRAW); }
      p = prog.surf; gl.useProgram(p); gl.uniformMatrix4fv(U(p, 'M'), false, M); gl.uniform3fv(U(p, 'eye'), e); gl.uniform3fv(U(p, 'light'), light); gl.uniform3fv(U(p, 'tint'), rgb(L.tint)); gl.uniform1f(U(p, 'a'), L.alpha); gl.uniform1f(U(p, 'top'), S.top); gl.uniform3fv(U(p, 'lev'), S.levels); gl.bindBuffer(gl.ARRAY_BUFFER, buf.surf); attr(p, [['p', 3], ['n', 3]], 6); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.index); for (const [test, part] of [[gl.GREATER, 0.38], [gl.LEQUAL, 1]]) { gl.depthFunc(test); gl.uniform1f(U(p, 'part'), part); gl.drawElements(gl.TRIANGLES, G * G * 6, gl.UNSIGNED_SHORT, 0); } /* first the parts behind bars, fainter, so that the whole shape can be followed */ gl.depthFunc(gl.LESS); clear(); } gl.depthMask(true); }
  return { ok, TALL, set, draw, project, pick, pickSurface, cam: () => cam }; }
root.Scene = Scene;
})(self);
