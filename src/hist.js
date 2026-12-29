/* The bivariate histogram and the density functions. Pure functions, no dependencies.
   Points are pairs (u, w) on the scale of the plot: u across, w up. */
(function (root) {
'use strict';
const mean = v => { let s = 0; for (const x of v) s += x; return s / v.length; };
const quant = (s, q) => { const p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (p - i) * ((s[i + 1] ?? s[i]) - s[i]); }; // s is sorted
/* Spread that a few extreme shares cannot inflate: the smaller of the standard deviation and IQR / 1.349 */
function spread(v) {
  if (v.length < 2) return 0; const m = mean(v), sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)), s = Float64Array.from(v).sort(), r = (quant(s, 0.75) - quant(s, 0.25)) / 1.349;
  return r > 0 ? Math.min(sd, r) : sd; }

/* Scott's rule for two dimensions: bin width 3.5 s n^(-1/4), kernel bandwidth s n^(-1/6) */
const binWidth = (v, n = v.length) => 3.5 * spread(v) * n ** -0.25, bandwidth = v => spread(v) * v.length ** (-1 / 6);

/* Bins start at whole multiples of the width, so zero is always a border and no bin mixes rises with falls */
function edges(lo, hi, width, most = 70) {
  let w = width > 0 ? width : (hi - lo) / 10 || 1; w = Math.max(w, (hi - lo) / most); const a = Math.floor(lo / w + 1e-9), b = Math.max(a + 1, Math.ceil(hi / w - 1e-9)); return { w, a, n: b - a, lo: a * w, hi: b * w }; }
const cell = (E, x) => { const i = Math.floor(x / E.w) - E.a; return i >= 0 && i < E.n ? i : -1; }; // a bin holds its lower limit but not its upper one
function bin(pts, X, Y) { const cells = new Map(); let out = 0; for (const p of pts) { const i = cell(X, p.u), j = cell(Y, p.w); if (i < 0 || j < 0) { out++; continue; } const k = j * X.n + i; let c = cells.get(k); if (!c) cells.set(k, c = { i, j, k, pts: [] }); c.pts.push(p); } return { cells: [...cells.values()], at: cells, out }; }

/* Density on a grid of (G + 1) x (G + 1) nodes over the plot: z[row * (G + 1) + column] */
const nodes = (E, G) => Float64Array.from({ length: G + 1 }, (_, i) => E.lo + (E.hi - E.lo) * i / G);
function kde(pts, X, Y, hx, hy, G) { // product of two normal kernels
  const n = pts.length, N = G + 1, z = new Float64Array(N * N); if (!n || !(hx > 0 && hy > 0)) return z; const gx = nodes(X, G), gy = nodes(Y, G), dx = gx[1] - gx[0], dy = gy[1] - gy[0], kx = new Float64Array(N), c = 1 / (2 * Math.PI * hx * hy * n);
  for (const p of pts) { const i0 = Math.max(0, Math.ceil((p.u - 6 * hx - X.lo) / dx)), i1 = Math.min(G, Math.floor((p.u + 6 * hx - X.lo) / dx)), j0 = Math.max(0, Math.ceil((p.w - 6 * hy - Y.lo) / dy)), j1 = Math.min(G, Math.floor((p.w + 6 * hy - Y.lo) / dy)); if (i0 > i1 || j0 > j1) continue;
    for (let i = i0; i <= i1; i++) kx[i] = Math.exp(-0.5 * ((gx[i] - p.u) / hx) ** 2); for (let j = j0; j <= j1; j++) { const k = c * Math.exp(-0.5 * ((gy[j] - p.w) / hy) ** 2); for (let i = i0; i <= i1; i++) z[j * N + i] += k * kx[i]; } }
  return z; }
function moments(pts) { const n = pts.length; if (n < 3) return null; const mu = mean(pts.map(p => p.u)), mw = mean(pts.map(p => p.w)); let a = 0, b = 0, c = 0; for (const p of pts) { const x = p.u - mu, y = p.w - mw; a += x * x; b += x * y; c += y * y; } a /= n; b /= n; c /= n; const det = a * c - b * b; return det > 1e-14 * a * c && det > 0 ? { n, mu, mw, a, b, c, det } : null; }
function normal(M, X, Y, G) { const N = G + 1, z = new Float64Array(N * N); if (!M) return z; const gx = nodes(X, G), gy = nodes(Y, G), k = 1 / (2 * Math.PI * Math.sqrt(M.det)); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = gx[i] - M.mu, y = gy[j] - M.mw; z[j * N + i] = k * Math.exp(-0.5 * (M.c * x * x - 2 * M.b * x * y + M.a * y * y) / M.det); } return z; }
function at(z, X, Y, G, u, w) { const N = G + 1, x = (u - X.lo) / (X.hi - X.lo) * G, y = (w - Y.lo) / (Y.hi - Y.lo) * G; if (!(x >= 0 && x <= G && y >= 0 && y <= G)) return 0; const i = Math.min(G - 1, Math.floor(x)), j = Math.min(G - 1, Math.floor(y)), a = x - i, b = y - j; return (1 - b) * ((1 - a) * z[j * N + i] + a * z[j * N + i + 1]) + b * ((1 - a) * z[(j + 1) * N + i] + a * z[(j + 1) * N + i + 1]); }
/* Mean of the density over a rectangle, from 8 x 8 places in it */
function over(z, X, Y, G, u0, u1, w0, w1) { let s = 0; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) s += at(z, X, Y, G, u0 + (u1 - u0) * (i + 0.5) / 8, w0 + (w1 - w0) * (j + 0.5) / 8); return s / 64; }
/* Place of the highest node k, refined by the quadratic surface through its neighbours */
function summit(z, X, Y, G, k) { const N = G + 1, i = k % N, j = Math.floor(k / N); if (!(z[k] > 0)) return null; let x = i, y = j; if (i > 0 && i < G && j > 0 && j < G) { const p = (z[k + 1] - z[k - 1]) / 2, q = (z[k + N] - z[k - N]) / 2, a = z[k + 1] - 2 * z[k] + z[k - 1], c = z[k + N] - 2 * z[k] + z[k - N], b = (z[k + N + 1] - z[k + N - 1] - z[k - N + 1] + z[k - N - 1]) / 4, det = a * c - b * b; if (det > 0) { const u = (b * q - c * p) / det, v = (b * p - a * q) / det; if (Math.abs(u) <= 1 && Math.abs(v) <= 1) { x += u; y += v; } } } return [X.lo + (X.hi - X.lo) * x / G, Y.lo + (Y.hi - Y.lo) * y / G]; }
/* Height above which the density holds a given part of the shares (Hyndman 1996: a quantile of the density at the shares) */
function regions(z, X, Y, G, pts, parts) { const d = Float64Array.from(pts, p => at(z, X, Y, G, p.u, p.w)).sort(); return parts.map(p => (d.length ? quant(d, 1 - p) : 0)); }
/* Marginal kernel density at the grid nodes */
function kde1(v, E, h, G) { const g = nodes(E, G); return g.map(x => { let s = 0; for (const y of v) { const q = (x - y) / h; if (q < 6 && q > -6) s += Math.exp(-0.5 * q * q); } return s / (v.length * h * Math.sqrt(2 * Math.PI)); }); }
/* Mardia's measures. A bivariate normal has skewness 0 and kurtosis 8. */
function mardia(pts, M = moments(pts)) { if (!M) return null; const s = 1 / Math.sqrt(M.a), t = Math.sqrt(M.a / M.det); let k = 0, t30 = 0, t21 = 0, t12 = 0, t03 = 0; for (const p of pts) { const x = p.u - M.mu, a = x * s, b = (p.w - M.mw - M.b / M.a * x) * t, r = a * a + b * b; k += r * r; t30 += a ** 3; t21 += a * a * b; t12 += a * b * b; t03 += b ** 3; } const n = M.n; return { skew: (t30 ** 2 + 3 * t21 ** 2 + 3 * t12 ** 2 + t03 ** 2) / n ** 2, kurt: k / n }; }
/* Line pieces of the curve z = level, in grid units */
function contour(z, G, level) { const N = G + 1, out = []; for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = z[j * N + i], b = z[j * N + i + 1], c = z[(j + 1) * N + i + 1], d = z[(j + 1) * N + i], P = [], cut = (p, q, x0, y0, x1, y1) => { if ((p > level) !== (q > level)) { const t = (level - p) / (q - p); P.push([x0 + t * (x1 - x0), y0 + t * (y1 - y0)]); } }; cut(a, b, i, j, i + 1, j); cut(b, c, i + 1, j, i + 1, j + 1); cut(c, d, i + 1, j + 1, i, j + 1); cut(d, a, i, j + 1, i, j); for (let q = 0; q + 1 < P.length; q += 2) out.push([P[q], P[q + 1]]); } return out; }
const api = { spread, binWidth, bandwidth, edges, cell, bin, nodes, kde, moments, normal, at, over, summit, regions, kde1, mardia, contour };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Hist = api;
})(typeof self !== 'undefined' ? self : this);
