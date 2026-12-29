/* Unpacks the prices, reads newer daily files, adjusts for splits, and computes percentage changes. Pure functions, no dependencies.
   A market holds its shares and, for each attribute, one array with a value for every share and day:
   F.c[share * days.length + day]. A day without trading is NaN. */
(function (root) {
'use strict';
const ATTR = [['c', 'Closing price', '$'], ['o', 'Opening price', '$'], ['h', 'High', '$'], ['l', 'Low', '$'], ['a', 'Typical price', '$'], ['v', 'Volume', ''], ['t', 'Dollar volume', '$']];
const RAW = ['c', 'o', 'h', 'l', 'v'], PRICE = ['c', 'o', 'h', 'l'], isPrice = a => 'cohla'.includes(a);

function unpack(u8) {
  const n = new DataView(u8.buffer, u8.byteOffset).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + n))), D = head.days.length; let at = 4 + n;
  const markets = head.markets.map(m => {
    const pos = {}; for (const a of ['on', ...RAW]) { pos[a] = at; at += m.len[a]; }
    const rd = a => { let x = 0, f = 1, b; do { b = u8[pos[a]++]; x += (b & 127) * f; f *= 128; } while (b > 127); return x; }, zz = a => { const x = rd(a); return x % 2 ? -(x + 1) / 2 : x / 2; };
    const S = m.sym.length, F = {}; for (const a of RAW) F[a] = new Float64Array(S * D).fill(NaN);
    for (let s = 0, i = 0; s < S; s++) { let c = 0; const unit = m.fine[s] ? 1e4 : 100; for (let d = 0; d < D; d++, i++) { if (!u8[pos.on++]) continue; c += zz('c'); F.c[i] = c / unit; for (const a of 'ohl') F[a][i] = (c + zz(a)) / unit; F.v[i] = rd('v'); } }
    return { id: m.id, shares: m.sym.map((s, i) => ({ s, name: m.name[i], type: m.type[i], cik: m.cik[i], ind: m.inds[m.ind[i]] })), ev: m.ev, F }; });
  return { days: head.days, markets }; }

/* ---------- daily files, written by update_days.py ---------- */
function cells(line) { if (!line.includes('"')) return line.split(','); const out = []; let f = '', q = false; for (const c of line) { if (c === '"') q = !q; else if (c === ',' && !q) { out.push(f); f = ''; } else f += c; } out.push(f); return out; }
function table(text, need) { const L = text.replace(/^\uFEFF/, '').split(/\r?\n/), H = cells(L[0]).map(s => s.trim()); if (need.some(k => !H.includes(k))) throw new Error(`the first line must name ${need.join(', ')}`); return L.slice(1).filter(l => l.trim()).map(l => { const c = cells(l); return Object.fromEntries(H.map((h, i) => [h, (c[i] || '').trim()])); }); }
function daily(text) { // -> [{ day, rows }]
  const by = new Map(); for (const r of table(text, ['Date', 'Ticker', 'Open', 'High', 'Low', 'Close', 'Volume'])) { const c = +r.Close, v = +r.Volume; if (!/^\d{4}-\d\d-\d\d$/.test(r.Date) || !(c > 0) || !(v > 0)) continue; const [q, p] = (r.Split || '').split(':').map(Number); if (!by.has(r.Date)) by.set(r.Date, []); by.get(r.Date).push({ s: r.Ticker, c, o: +r.Open || c, h: +r.High || c, l: +r.Low || c, v, split: p > 0 && q > 0 ? [p, q] : null }); }
  if (!by.size) throw new Error('no prices were found in the file'); return [...by].map(([day, rows]) => ({ day, rows })).sort((a, b) => (a.day < b.day ? -1 : 1)); }
const tickers = text => new Map(table(text, ['Ticker', 'Exchange', 'Type', 'Industry', 'CIK', 'Name']).map(r => [r.Ticker, { m: r.Exchange, s: r.Ticker, name: r.Name, type: r.Type, cik: +r.CIK, ind: r.Industry }]));

function merge(db, files, info = new Map()) { // add or replace whole days; info describes tickers that the page does not know yet
  files = [...files].sort((a, b) => (a.day < b.day ? -1 : 1)); const days = [...new Set([...db.days, ...files.map(f => f.day)])].sort(), D = days.length, D0 = db.days.length, to = db.days.map(d => days.indexOf(d)), wipe = new Set(files.map(f => days.indexOf(f.day)));
  const M = db.markets.map(m => ({ id: m.id, shares: m.shares.map(x => ({ ...x })), ev: m.ev.filter(e => !files.some(f => f.day === e[1])), put: [] })), at = new Map(); M.forEach((m, j) => m.shares.forEach((x, i) => at.set(x.s, [j, i])));
  const firms = new Map(); M.forEach((m, j) => m.shares.forEach((x, i) => { if (x.cik && x.type === 'C') firms.set(x.cik, [...(firms.get(x.cik) || []), [j, i]]); }));
  for (const f of files) { const here = new Set(f.rows.map(r => r.s)); for (const r of f.rows) { let w = at.get(r.s); if (!w) { const n = info.get(r.s), j = n ? M.findIndex(m => m.id === n.m) : -1; if (j < 0) continue;
        const old = n.type === 'C' ? (firms.get(n.cik) || []).filter(([a, i]) => !here.has(M[a].shares[i].s)) : []; // the only share of the same company, gone on the day the new ticker appears: the ticker was changed
        const { m: _, ...x } = n; if (old.length === 1 && firms.get(n.cik).length === 1) { w = old[0]; M[w[0]].shares[w[1]].s = r.s; } else { w = [j, M[j].shares.length]; M[j].shares.push(x); } at.set(r.s, w); }
      M[w[0]].put.push([w[1], f.day, r]); if (r.split) M[w[0]].ev.push([w[1], f.day, ...r.split]); } }
  return { days, markets: M.map((m, j) => { const F = {}, o = db.markets[j]; for (const a of RAW) { const n = F[a] = new Float64Array(m.shares.length * D).fill(NaN), was = o.F[a]; for (let s = 0; s < o.shares.length; s++) for (let d = 0; d < D0; d++) if (!wipe.has(to[d])) n[s * D + to[d]] = was[s * D0 + d]; for (const [i, day, r] of m.put) n[i * D + days.indexOf(day)] = r[a]; } return { id: m.id, shares: m.shares, ev: m.ev, F }; }) }; }

/* ---------- splits ----------
   The data list every split with its day. A split of ratio p/q (1/10 for ten new shares in place of one) multiplies earlier prices by p/q and divides
   earlier volumes by it. US shares have no daily price limit, so a large step in the price is never read as a split. */
const derive = F => { const n = F.c.length; F.a = new Float64Array(n); F.t = new Float64Array(n); for (let i = 0; i < n; i++) { F.a[i] = (F.h[i] + F.l[i] + F.c[i]) / 3; F.t[i] = F.a[i] * F.v[i]; } return F; };
function adjust(db, on = true) { const D = db.days.length; return { ...db, markets: db.markets.map(m => { const F = {}, events = new Map(); for (const a of RAW) F[a] = m.F[a].slice(); if (on) for (const [s, day, p, q] of m.ev) { const d = db.days.findIndex(x => x >= day); if (d < 1) continue; for (let i = s * D; i < s * D + d; i++) { for (const a of PRICE) F[a][i] *= p / q; F.v[i] /= p / q; } events.set(s, [...(events.get(s) || []), { d, p, q }]); } return { ...m, F: derive(F), events }; }) }; }

/* ---------- percentage change: 100 (Y_t - Y_t-k) / Y_t-k ---------- */
function changes(m, D, t, k) { // a share that did not trade on day t or t-k takes its previous available value
  const out = { rows: [], idle: 0, fresh: 0 }, back = (s, d) => { for (; d >= 0; d--) if (m.F.c[s * D + d] > 0) return d; return -1; };
  for (let s = 0; s < m.shares.length; s++) { const b = back(s, t - k), a = back(s, t); if (a < 0) continue; if (b < 0) { out.fresh++; continue; } if (a === b) { out.idle++; continue; } const r = { m: m.id, i: s, ...m.shares[s], a, b, pc: {} }; for (const [f] of ATTR) { const y = m.F[f][s * D + a], x = m.F[f][s * D + b]; r.pc[f] = x > 0 ? 100 * (y - x) / x : NaN; } r.now = m.F.t[s * D + a]; r.ev = (m.events?.get(s) || []).filter(e => e.d > b && e.d <= a); out.rows.push(r); }
  return out; }

/* ---------- statistics ---------- */
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
function line(x, y) { const n = x.length; if (n < 3) return null; const mx = mean(x), my = mean(y); let xx = 0, yy = 0, xy = 0; for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; xx += a * a; yy += b * b; xy += a * b; } if (!(xx > 0 && yy > 0)) return null; const b = xy / xx; return { n, a: my - b * mx, b, r: xy / Math.sqrt(xx * yy) }; }
function ranks(v) { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = new Array(v.length); for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let q = i; q < j; q++) r[o[q][1]] = (i + j + 1) / 2; i = j; } return r; }
const spearman = (x, y) => line(ranks(x), ranks(y))?.r ?? NaN, quant = (v, q) => { const s = [...v].sort((a, b) => a - b), p = (s.length - 1) * q, i = Math.floor(p); return s.length ? s[i] + (p - i) * ((s[i + 1] ?? s[i]) - s[i]) : NaN; };
/* Box plot fences (Tukey): beyond 1.5 interquartile ranges from the quartiles a value is an outlier, beyond 3 it is an extreme value. */
function fences(v) { if (v.length < 8) return null; const q1 = quant(v, 0.25), q3 = quant(v, 0.75), w = q3 - q1; return w > 0 ? { q1, q3, w, lo: q1 - 1.5 * w, hi: q3 + 1.5 * w, lo3: q1 - 3 * w, hi3: q3 + 3 * w } : null; }
const far = (F, x) => (!F ? 0 : x > F.hi ? (x - F.q3) / F.w : x < F.lo ? (x - F.q1) / F.w : 0); // 0 inside the fences, else the distance from the quartile in interquartile ranges, with its sign
const api = { fences, far, ATTR, RAW, isPrice, unpack, daily, tickers, merge, adjust, changes, line, spearman, quant };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
