/* ribbon.js: a small WebGL protein viewer for lab-notes. No dependencies.
   Why it is quick: the whole structure is one static mesh drawn in one call,
   nothing is drawn while the view is still, a recolour only re-sends colours,
   and resolution drops briefly if a drag can't keep up.
   Use:  const v = Ribbon.create(div); v.load(text, 'cif'); v.color('plddt');
   It also answers the handful of 3Dmol calls listed in shim() below. */
(function (root) {
'use strict';
/* ───── reading files ───── */
const METAL = /^(FE|ZN|CA|MG|MN|CU|NI|CO|NA|K|CD|HG|PT|GA|AL|TB|EU|GD|YB)$/;
const WATER = /^(HOH|WAT|DOD|H2O)$/;
function parsePDB(t) {
  const out = []; let p = 0;
  while (p < t.length) {
    let e = t.indexOf('\n', p); if (e < 0) e = t.length;
    const h = t.substr(p, 6);
    if (h === 'ENDMDL') break;
    if (h === 'ATOM  ' || h === 'HETATM') {
      const l = t.slice(p, e), name = l.substr(12, 4).trim();
      let el = l.substr(76, 2).trim().toUpperCase();
      if (!el) el = /^[ \d]/.test(l.substr(12, 1)) ? name.replace(/^\d+/, '')[0] : name.replace(/\d.*/, '').slice(0, h === 'HETATM' ? 2 : 1).toUpperCase();
      out.push({ het: h === 'HETATM', atom: name, alt: l[16] === ' ' ? '' : l[16], resn: l.substr(17, 3).trim(), chain: l[21].trim() || 'A', resi: parseInt(l.substr(22, 4), 10), ins: (l[26] || '').trim(),
        x: +l.substr(30, 8), y: +l.substr(38, 8), z: +l.substr(46, 8), b: parseFloat(l.substr(60, 6)) || 0, elem: el });
    }
    p = e + 1;
  }
  return out;
}
function parseCIF(t) {
  const out = [], start = t.search(/^_atom_site\./m); if (start < 0) return out;
  const cols = {}; let n = 0, p = start, model = null, held = [];
  const split = l => /['"]/.test(l) ? (l.match(/'(?:[^']|'(?=\S))*'|"(?:[^"]|"(?=\S))*"|\S+/g) || []).map(s => /^(['"]).*\1$/.test(s) && s.length > 1 ? s.slice(1, -1) : s) : l.trim().split(/\s+/);
  while (p < t.length) {
    let e = t.indexOf('\n', p); if (e < 0) e = t.length;
    const l = t.slice(p, e); p = e + 1;
    if (l.startsWith('_atom_site.')) { cols[l.trim().slice(11).split(/\s/)[0]] = n++; continue; }
    if (l[0] === '#' || l.startsWith('loop_') || l[0] === '_') break;
    if (!l.trim()) continue;
    let f = split(l); if (held.length) f = held.concat(f);
    if (f.length < n) { held = f; continue; } held = [];
    const g = k => { const v = cols[k] == null ? '' : f[cols[k]]; return v === '.' || v === '?' ? '' : v; };
    const m = g('pdbx_PDB_model_num'); if (model === null) model = m; else if (m !== model) break;
    out.push({ het: g('group_PDB') === 'HETATM', atom: g('auth_atom_id') || g('label_atom_id'), alt: g('label_alt_id'), resn: g('auth_comp_id') || g('label_comp_id'), chain: g('auth_asym_id') || g('label_asym_id') || 'A',
      resi: parseInt(g('auth_seq_id') || g('label_seq_id'), 10) || 0, ins: g('pdbx_PDB_ins_code'), x: +g('Cartn_x'), y: +g('Cartn_y'), z: +g('Cartn_z'), b: parseFloat(g('B_iso_or_equiv')) || 0, elem: g('type_symbol').toUpperCase() });
  }
  return out;
}
function group(atoms) {
  const res = []; let cur = null, key = null;
  for (const a of atoms) {
    if (!isFinite(a.x + a.y + a.z) || a.elem === 'H' || a.elem === 'D') continue;
    const k = a.chain + '|' + a.resi + '|' + a.ins + '|' + a.resn;
    if (k !== key) { key = k; cur = { chain: a.chain, resi: a.resi, ins: a.ins, resn: a.resn, atoms: [], at: {}, b: 0, ss: 'C' }; res.push(cur); }
    if (cur.at[a.atom]) continue; /* first alternate position wins */
    cur.at[a.atom] = a; cur.atoms.push(a); a.res = cur;
  }
  res.forEach((r, i) => {
    r.i = i; r.b = (r.at.CA || r.atoms[0]).b;
    r.kind = r.at.CA && r.at.CA.elem !== 'CA' && (r.at.N && r.at.C || !r.atoms[0].het) ? 'aa' : r.at["C4'"] && r.at["C1'"] && (r.at.P || r.at["O3'"]) && !(r.atoms[0].het && r.atoms.length > 26) ? 'na' : WATER.test(r.resn) ? 'water' : 'lig';
    if (r.kind === 'lig') r.b = r.atoms.reduce((t, a) => t + a.b, 0) / r.atoms.length;
  });
  return res;
}
/* ───── secondary structure from backbone hydrogen bonds (Kabsch & Sander energies) ───── */
const d2 = (a, b) => { const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return x * x + y * y + z * z; };
const dist = (a, b) => Math.sqrt(d2(a, b));
function assignSS(res) {
  const R = res.filter(r => r.kind === 'aa'), n = R.length, link = new Uint8Array(n), H = new Array(n);
  R.forEach((r, i) => {
    r.ss = 'C'; const q = R[i - 1];
    if (q && q.chain === r.chain && d2(q.at.CA, r.at.CA) < 20) {
      link[i] = 1;
      if (q.at.C && q.at.O && r.at.N && r.resn !== 'PRO') { const c = q.at.C, o = q.at.O, l = dist(c, o) || 1, N = r.at.N; H[i] = { x: N.x + (c.x - o.x) / l, y: N.y + (c.y - o.y) / l, z: N.z + (c.z - o.z) / l }; }
    }
  });
  const grid = new Map(), S = 9, key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512, cell = v => Math.floor(v / S);
  R.forEach((r, i) => { const c = r.at.CA, k = key(cell(c.x), cell(c.y), cell(c.z)); grid.has(k) ? grid.get(k).push(i) : grid.set(k, [i]); });
  const bonds = new Set(), partners = [];
  for (let d = 0; d < n; d++) {
    if (!H[d]) continue; const N = R[d].at.N, h = H[d], ca = R[d].at.CA, X = cell(ca.x), Y = cell(ca.y), Z = cell(ca.z);
    for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (let z = Z - 1; z <= Z + 1; z++) {
      const g = grid.get(key(x, y, z)); if (!g) continue;
      for (const a of g) {
        if (a === d || a === d - 1) continue; const O = R[a].at.O, C = R[a].at.C; if (!O || !C || d2(O, N) > 27) continue;
        const e = 27.9 * (1 / Math.max(.5, dist(O, N)) + 1 / Math.max(.5, dist(C, h)) - 1 / Math.max(.5, dist(O, h)) - 1 / Math.max(.5, dist(C, N)));
        if (e < -.5) { bonds.add(a * n + d); partners.push([a, d]); }
      }
    }
  }
  const hb = (a, d) => a >= 0 && d >= 0 && a < n && d < n && bonds.has(a * n + d);
  const run = (i, j) => { for (let k = i + 1; k <= j; k++) if (!link[k]) return false; return true; };
  for (let i = 1; i + 4 < n; i++) if (hb(i - 1, i + 3) && hb(i, i + 4) && run(i - 1, i + 4)) for (let k = i; k < i + 4; k++) R[k].ss = 'H';
  const br = new Map(), add = (i, j) => { if (Math.abs(i - j) < 3 || i < 0 || j < 0 || i >= n || j >= n) return; for (const [a, b] of [[i, j], [j, i]]) (br.get(a) || br.set(a, new Set()).get(a)).add(b); };
  /* every bridge contains a hydrogen bond near it, so only look around known bonds */
  for (const [a, d] of partners) for (let i = a - 1; i <= a + 1; i++) for (let j = d - 1; j <= d + 1; j++) {
    if (br.has(i) && br.get(i).has(j)) continue;
    if ((hb(i, j) && hb(j, i)) || (hb(i - 1, j + 1) && hb(j - 1, i + 1)) || (hb(i - 1, j) && hb(j, i + 1)) || (hb(j - 1, i) && hb(i, j + 1))) add(i, j);
  }
  const near = (i, k) => br.has(i) && br.has(k) && [...br.get(i)].some(p => [...br.get(k)].some(q => Math.abs(p - q) < 6));
  for (const i of br.keys()) for (const k of [i + 1, i + 2]) if (near(i, k) && run(i, k)) for (let m = i; m <= k; m++) if (R[m].ss !== 'H') R[m].ss = 'E';
  /* drop scraps too short to draw as a shape */
  for (let i = 0; i < n;) { let j = i + 1; while (j < n && R[j].ss === R[i].ss && link[j]) j++; if ((R[i].ss === 'E' && j - i < 3) || (R[i].ss === 'H' && j - i < 4)) for (let k = i; k < j; k++) R[k].ss = 'C'; i = j; }
  return link;
}
/* ───── mesh ───── */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, V = a => [a.x, a.y, a.z];
function Mesh(nv, ni) { this.p = new Float32Array(nv * 3); this.n = new Int8Array(nv * 4); this.r = new Float32Array(nv); this.e = new Uint8Array(nv); this.i = new Uint32Array(ni); this.nv = this.ni = 0; }
Mesh.prototype = {
  room(v, i) { const g = (a, need, C) => { if (need <= a.length) return a; const b = new C(Math.max(need, a.length * 2)); b.set(a); return b; };
    this.p = g(this.p, (this.nv + v) * 3, Float32Array); this.n = g(this.n, (this.nv + v) * 4, Int8Array); this.r = g(this.r, this.nv + v, Float32Array); this.e = g(this.e, this.nv + v, Uint8Array); this.i = g(this.i, this.ni + i, Uint32Array); },
  v(x, y, z, a, b, c, r, e) { const k = this.nv++; this.p[k * 3] = x; this.p[k * 3 + 1] = y; this.p[k * 3 + 2] = z; this.n[k * 4] = a * 127; this.n[k * 4 + 1] = b * 127; this.n[k * 4 + 2] = c * 127; this.r[k] = r; this.e[k] = e; return k; },
  t(a, b, c) { this.i[this.ni++] = a; this.i[this.ni++] = b; this.i[this.ni++] = c; }
};
const ROUND = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)]);
const BOX = [[1, -1, 1, 0], [1, 1, 1, 0], [1, 1, 0, 1], [-1, 1, 0, 1], [-1, 1, -1, 0], [-1, -1, -1, 0], [-1, -1, 0, -1], [1, -1, 0, -1]];
const ELS = ['', 'C', 'N', 'O', 'S', 'P', 'FE', 'HAL', 'MET', 'X'], ECOL = [0, 0x2f9a86, 0x3f6fe0, 0xe0453a, 0xe6c02a, 0xf08c22, 0xd9691e, 0x35b36b, 0x7d6bd6, 0xd16bb5];
const elem = e => { const k = ELS.indexOf(e); return k > 0 && k < 7 ? k : /^(F|CL|BR|I)$/.test(e) ? 7 : METAL.test(e) ? 8 : 9; };
function trace(mesh, seg, steps) {
  const n = seg.length; if (n < 2) return;
  const P = seg.map(r => V(r.kind === 'aa' ? r.at.CA : r.at["C4'"])), Q = P.map(p => p.slice()), D = [];
  /* flatten the zig-zag of a strand so it draws as a smooth arrow */
  for (let i = 1; i < n - 1; i++) if (seg[i].ss === 'E') for (let k = 0; k < 3; k++) Q[i][k] = (P[i - 1][k] + 2 * P[i][k] + P[i + 1][k]) / 4;
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], T = nrm(sub(b, a)); let w = seg[i].at.O && seg[i].kind === 'aa' && seg[i].at.C ? sub(V(seg[i].at.O), V(seg[i].at.C)) : i && i < n - 1 ? sub(sub(P[i], a), sub(b, P[i])) : [T[1], T[2], T[0]];
    const d = dot(w, T); w = nrm([w[0] - d * T[0], w[1] - d * T[1], w[2] - d * T[2]]);
    if (i && dot(w, D[i - 1]) < 0) w = [-w[0], -w[1], -w[2]]; D.push(w);
  }
  const S = D.map((d, i) => { const a = D[Math.max(0, i - 1)], b = D[Math.min(n - 1, i + 1)]; return nrm([a[0] + 2 * d[0] + b[0], a[1] + 2 * d[1] + b[1], a[2] + 2 * d[2] + b[2]]); });
  const at = u => {
    const i = Math.max(0, Math.min(n - 2, Math.floor(u))), f = u - i, p0 = Q[Math.max(0, i - 1)], p1 = Q[i], p2 = Q[i + 1], p3 = Q[Math.min(n - 1, i + 2)], p = [], t = [];
    for (let k = 0; k < 3; k++) { const a = -p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k], b = 2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k], c = p2[k] - p0[k]; p[k] = .5 * (2 * p1[k] + c * f + b * f * f + a * f * f * f); t[k] = .5 * (c + 2 * b * f + 3 * a * f * f); }
    const T = nrm(t); let s = [0, 1, 2].map(k => S[i][k] * (1 - f) + S[i + 1][k] * f); const d = dot(s, T); s = nrm([s[0] - d * T[0], s[1] - d * T[1], s[2] - d * T[2]]); return { p, T, s, m: crs(T, s) };
  };
  for (let a = 0; a < n;) {
    let b = a; while (b + 1 < n && seg[b + 1].ss === seg[a].ss) b++;
    const ss = seg[a].ss, u0 = Math.max(0, a - .5), u1 = Math.min(n - 1, b + .5), na = seg[a].kind === 'na', cnt = Math.max(1, Math.round((u1 - u0) * steps)), us = [];
    const head = ss === 'E' ? Math.max(u0, u1 - 1.4) : 9e9;
    for (let k = 0; k <= cnt; k++) { const u = u0 + (u1 - u0) * k / cnt; if (u > head && (!us.length || us[us.length - 1][0] < head)) { us.push([head, 1]); us.push([head, 1.75]); } if (Math.abs(u - head) > 1e-4) us.push([u, u > head ? .08 + 1.67 * (u1 - u) / (u1 - head) : 1]); }
    mesh.room((us.length + 2) * 8, us.length * 48 + 36); let prev = -1;
    us.forEach(([u, k], j) => {
      const f = at(u), id = seg[Math.min(b, Math.max(a, Math.round(u)))].i, w = ss === 'H' ? 1.25 : ss === 'E' ? 1.05 * k : na ? .55 : .27, h = ss === 'H' ? .24 : ss === 'E' ? .2 : na ? .55 : .27, base = mesh.nv;
      for (let q = 0; q < 8; q++) { const c = ss === 'E' ? BOX[q] : [ROUND[q][0], ROUND[q][1], ROUND[q][0] / w, ROUND[q][1] / h], x = c[0] * w, y = c[1] * h, N = nrm([0, 1, 2].map(z => f.s[z] * c[2] + f.m[z] * c[3])); mesh.v(f.p[0] + f.s[0] * x + f.m[0] * y, f.p[1] + f.s[1] * x + f.m[1] * y, f.p[2] + f.s[2] * x + f.m[2] * y, N[0], N[1], N[2], id, 0); }
      if (prev >= 0) for (let q = 0; q < 8; q++) { const r = (q + 1) % 8; mesh.t(prev + q, base + q, base + r); mesh.t(prev + q, base + r, prev + r); }
      if (!j || j === us.length - 1) { const s = j ? 1 : -1, c = mesh.nv; for (let q = 0; q < 8; q++) { const o = (base + q) * 3; mesh.v(mesh.p[o], mesh.p[o + 1], mesh.p[o + 2], f.T[0] * s, f.T[1] * s, f.T[2] * s, id, 0); } for (let q = 1; q < 7; q++) mesh.t(c, c + q, c + q + 1); }
      prev = base;
    });
    a = b + 1;
  }
}
const sphere = (A, B) => { const v = [], t = []; for (let i = 0; i <= B; i++) for (let j = 0; j < A; j++) { const y = Math.PI * i / B, x = 2 * Math.PI * j / A; v.push([Math.sin(y) * Math.cos(x), Math.cos(y), Math.sin(y) * Math.sin(x)]); } for (let i = 0; i < B; i++) for (let j = 0; j < A; j++) { const a = i * A + j, b = i * A + (j + 1) % A; if (i) t.push([a, b, a + A]); if (i < B - 1) t.push([b, b + A, a + A]); } return { v, t }; };
const BALL = sphere(10, 6), BALL_LOW = sphere(6, 4), ring = n => Array.from({ length: n }, (_, k) => [Math.cos(k * 2 * Math.PI / n), Math.sin(k * 2 * Math.PI / n)]), R5 = ring(5), R3 = ring(3);
function ball(m, a, r, e, B) { B = B || BALL; m.room(B.v.length, B.t.length * 3); const o = m.nv; for (const v of B.v) m.v(a.x + v[0] * r, a.y + v[1] * r, a.z + v[2] * r, v[0], v[1], v[2], a.res.i, e); for (const t of B.t) m.t(o + t[0], o + t[1], o + t[2]); }
function rod(m, a, b, r, ea, eb, C) {
  C = C || ROUND; const L = C.length, A = V(a), B = V(b), M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2], T = nrm(sub(B, A)), s = nrm(crs(T, Math.abs(T[0]) < .8 ? [1, 0, 0] : [0, 1, 0])), n = crs(T, s);
  for (const [p, q, x, e] of [[A, M, a, ea], [M, B, b, eb]]) { m.room(2 * L, 6 * L); const o = m.nv; for (const c of [p, q]) for (const [u, w] of C) { const X = s[0] * u + n[0] * w, Y = s[1] * u + n[1] * w, Z = s[2] * u + n[2] * w; m.v(c[0] + X * r, c[1] + Y * r, c[2] + Z * r, X, Y, Z, x.res.i, e); } for (let k = 0; k < L; k++) { const j = (k + 1) % L; m.t(o + k, o + L + k, o + L + j); m.t(o + k, o + L + j, o + j); } }
}
/* look: 'ball' for ligands and metal sites, 'stick' for whole-protein sticks */
function sticks(m, atoms, carbon, look) {
  const n = atoms.length, plain = look === 'stick', B = n > 4000 ? BALL_LOW : BALL, C = n > 20000 ? R3 : n > 4000 ? R5 : ROUND, cell = new Map(), g = v => Math.floor(v / 2.6) + 4096, col = a => carbon && a.elem === 'C' ? 0 : elem(a.elem), big = /^(S|P|CL|BR|I|SE)$/;
  atoms.forEach((a, i) => { const k = (g(a.x) * 8192 + g(a.y)) * 8192 + g(a.z); cell.has(k) ? cell.get(k).push(i) : cell.set(k, [i]); });
  atoms.forEach((a, i) => {
    const mt = METAL.test(a.elem) && a.atom.toUpperCase().startsWith(a.elem); if (mt || !plain || n <= 20000) ball(m, a, mt ? .95 : plain ? .2 : .27, col(a), mt ? BALL : B); if (mt) return;
    const X = g(a.x), Y = g(a.y), Z = g(a.z), ba = big.test(a.elem) ? 1.15 : .85;
    for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (let z = Z - 1; z <= Z + 1; z++) { const l = cell.get((x * 8192 + y) * 8192 + z); if (l) for (const j of l) {
      if (j <= i) continue; const b = atoms[j]; if (METAL.test(b.elem) && b.elem !== 'CA') continue; const lim = ba + (big.test(b.elem) ? 1.15 : .85) + .2; if (d2(a, b) < lim * lim) rod(m, a, b, plain ? .2 : .17, col(a), col(b), C); } } });
}
/* ───── molecular surface ─────
   A smooth density is summed over the atoms on a grid and its skin is meshed (surface nets).
   It is close to, but not exactly, the surface a rolling water probe would give.
   Kept self-contained so its source can be handed to a background worker. */
function surfaceMesh(xyz, rad, cellsMax) {
  const n = rad.length, K = 2.2, REACH = Math.sqrt(1 + 5 / K), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n * 3; i++) { const q = i % 3; lo[q] = Math.min(lo[q], xyz[i]); hi[q] = Math.max(hi[q], xyz[i]); }
  const pad = 4.5, vol = (hi[0] - lo[0] + 2 * pad) * (hi[1] - lo[1] + 2 * pad) * (hi[2] - lo[2] + 2 * pad), h = Math.max(.7, Math.cbrt(vol / cellsMax)), D = [0, 1, 2].map(q => Math.ceil((hi[q] - lo[q] + 2 * pad) / h) + 1), X = D[0], Y = D[1], Z = D[2], XY = X * Y;
  const f = new Float32Array(XY * Z), top = new Float32Array(XY * Z), own = new Int32Array(XY * Z).fill(-1), o = lo.map(v => v - pad);
  for (let a = 0; a < n; a++) {
    const x = (xyz[a * 3] - o[0]) / h, y = (xyz[a * 3 + 1] - o[1]) / h, z = (xyz[a * 3 + 2] - o[2]) / h, R = rad[a] / h, c = R * REACH, c2 = c * c, k = K / (R * R);
    for (let kz = Math.ceil(z - c); kz <= z + c; kz++) for (let ky = Math.ceil(y - c); ky <= y + c; ky++) { const b = (kz - z) * (kz - z) + (ky - y) * (ky - y); if (b > c2) continue; const w = Math.sqrt(c2 - b);
      for (let kx = Math.ceil(x - w), p = kz * XY + ky * X + kx; kx <= x + w; kx++, p++) { const e = Math.exp(K - k * (b + (kx - x) * (kx - x))); f[p] += e; if (e > top[p]) { top[p] = e; own[p] = a; } } }
  }
  const at = new Int32Array(XY * Z).fill(-1), P = [], N = [], A = [], I = [], off = [0, 1, X, X + 1, XY, XY + 1, XY + X, XY + X + 1], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < Z - 1; z++) for (let y = 0; y < Y - 1; y++) for (let x = 0; x < X - 1; x++) {
    const p = z * XY + y * X + x; let m = 0; for (let c = 0; c < 8; c++) if (f[p + off[c]] > 1) m |= 1 << c; if (!m || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, k = 0; for (const [a, b] of E) if ((m >> a & 1) !== (m >> b & 1)) { const u = f[p + off[a]], v = f[p + off[b]], t = (1 - u) / (v - u); sx += (a & 1) + t * ((b & 1) - (a & 1)); sy += (a >> 1 & 1) + t * ((b >> 1 & 1) - (a >> 1 & 1)); sz += (a >> 2) + t * ((b >> 2) - (a >> 2)); k++; } sx /= k; sy /= k; sz /= k;
    const g = q => f[p + off[q]], L = (a, b, t) => a + (b - a) * t; let gx = L(L(g(1) - g(0), g(3) - g(2), sy), L(g(5) - g(4), g(7) - g(6), sy), sz), gy = L(L(g(2) - g(0), g(3) - g(1), sx), L(g(6) - g(4), g(7) - g(5), sx), sz), gz = L(L(g(4) - g(0), g(5) - g(1), sx), L(g(6) - g(2), g(7) - g(3), sx), sy); const l = Math.hypot(gx, gy, gz) || 1;
    let best = -1, bv = 0; for (let c = 0; c < 8; c++) if (top[p + off[c]] > bv) { bv = top[p + off[c]]; best = own[p + off[c]]; }
    at[p] = A.length; P.push(o[0] + (x + sx) * h, o[1] + (y + sy) * h, o[2] + (z + sz) * h); N.push(-gx / l, -gy / l, -gz / l); A.push(best);
    const inside = m & 1, quad = (a, b, c, d) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; inside ? I.push(a, b, c, a, c, d) : I.push(a, c, b, a, d, c); };
    if (inside !== (m >> 1 & 1) && y && z) quad(at[p - X - XY], at[p - XY], at[p], at[p - X]); if (inside !== (m >> 2 & 1) && x && z) quad(at[p - 1 - XY], at[p - 1], at[p], at[p - XY]); if (inside !== (m >> 4 & 1) && x && y) quad(at[p - 1 - X], at[p - X], at[p], at[p - 1]);
  }
  /* throw away tiny bubbles buried inside the protein */
  const up = Int32Array.from(A, (_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, size = new Int32Array(A.length); for (let i = 0; i < I.length; i += 3) { const a = root(I[i]); up[root(I[i + 1])] = a; up[root(I[i + 2])] = a; } for (let i = 0; i < A.length; i++) size[root(i)]++;
  let big = 0; for (const v of size) if (v > big) big = v; const lim = Math.min(200, big * .3), keep = []; for (let i = 0; i < I.length; i += 3) if (size[root(I[i])] >= lim) keep.push(I[i], I[i + 1], I[i + 2]);
  return { p: new Float32Array(P), n: Int8Array.from({ length: A.length * 4 }, (_, i) => i % 4 === 3 ? 0 : N[(i >> 2) * 3 + i % 4] * 127), a: new Int32Array(A), i: new Uint32Array(keep), h };
}
const VDW = { C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, SE: 1.9 };
function surfaceInput(S) { const at = [].concat(...S.poly.map(r => r.atoms)), xyz = new Float32Array(at.length * 3), rad = new Float32Array(at.length); at.forEach((a, i) => { xyz[i * 3] = a.x; xyz[i * 3 + 1] = a.y; xyz[i * 3 + 2] = a.z; rad[i] = (VDW[a.elem] || 1.7) + .25; }); return { at, xyz, rad }; }
const CELLS = 3e6;
function surfaceAsync(S) {
  const q = surfaceInput(S), done = m => ({ p: m.p, n: m.n, i: m.i, nv: m.a.length, ni: m.i.length, r: Float32Array.from(m.a, a => q.at[a] ? q.at[a].res.i : 0), e: new Uint8Array(m.a.length), h: m.h }), here = () => done(surfaceMesh(q.xyz, q.rad, CELLS));
  return new Promise((ok, no) => { let w, url; const end = () => { w && w.terminate(); url && URL.revokeObjectURL(url); }, local = () => { end(); try { ok(here()); } catch (e) { no(e); } };
    try { url = URL.createObjectURL(new Blob([surfaceMesh.toString() + ';onmessage=e=>{const m=' + surfaceMesh.name + '(...e.data);postMessage(m,[m.p.buffer,m.n.buffer,m.a.buffer,m.i.buffer])}'], { type: 'text/javascript' })); w = new Worker(url); w.onmessage = e => { end(); ok(done(e.data)); }; w.onerror = e => { e.preventDefault(); local(); }; w.postMessage([q.xyz, q.rad, CELLS]); } catch (e) { local(); } });
}
function build(text, fmt) {
  const cif = fmt ? /cif/i.test(fmt) : /^\s*(data_|#|loop_)/.test(text), res = group(cif ? parseCIF(text) : parsePDB(text));
  if (!res.length) throw new Error('No atoms found in this file');
  assignSS(res); const poly = res.filter(r => r.kind === 'aa' || r.kind === 'na'), steps = poly.length > 6000 ? 3 : poly.length > 2500 ? 4 : 6, m = new Mesh(poly.length * steps * 9 + 256, poly.length * steps * 52 + 512);
  for (let i = 0; i < poly.length;) { let j = i + 1; const c = r => r.kind === 'aa' ? r.at.CA : r.at["C4'"]; while (j < poly.length && poly[j].chain === poly[i].chain && poly[j].kind === poly[i].kind && d2(c(poly[j - 1]), c(poly[j])) < (poly[i].kind === 'aa' ? 20 : 64)) j++; trace(m, poly.slice(i, j), steps); i = j; }
  poly.forEach(r => { if (r.kind !== 'na') return; const a = r.at["C1'"], b = r.at.N9 ? r.at.N1 : r.at.N3; if (b) { rod(m, r.at["C4'"], a, .25, 0, 0); rod(m, a, b, .25, 0, 0); } });
  const lig = res.filter(r => r.kind === 'lig'), la = [].concat(...lig.map(r => r.atoms)); const g = new Mesh(2048, 8192); if (la.length < 20000) sticks(g, la, false);
  /* metal sites: show the residues holding each metal, and how far away they are */
  const sites = [], shown = new Set(); la.filter(a => METAL.test(a.elem) && a.atom.toUpperCase().startsWith(a.elem)).forEach(M => { for (const r of res) { if (r === M.res || d2(r.atoms[0], M) > 400) continue; for (const a of r.atoms) if (/^(N|O|S)$/.test(a.elem) && d2(a, M) < 7.84) { sites.push({ metal: M, atom: a, d: dist(a, M) }); rod(g, M, a, .06, 1, 1); if (r.kind === 'aa') shown.add(r); } } });
  shown.forEach(r => sticks(g, r.atoms.filter(a => !/^(N|C|O)$/.test(a.atom)), true));
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], every = f => { for (const q of [m, g]) for (let k = 0; k < q.nv; k++) f(q.p, k * 3); }; every((p, k) => { for (let q = 0; q < 3; q++) { if (p[k + q] < lo[q]) lo[q] = p[k + q]; if (p[k + q] > hi[q]) hi[q] = p[k + q]; } });
  if (!m.nv && !g.nv) throw new Error('Nothing to draw in this file'); const c = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2); let rad = 0; every((p, k) => { const x = p[k] - c[0], y = p[k + 1] - c[1], z = p[k + 2] - c[2]; rad = Math.max(rad, x * x + y * y + z * z); });
  return { res, poly, kind: guessKind(text, res), mesh: m, ligand: g, center: c, radius: Math.sqrt(rad), sites };
}
/* ───── colours ───── */
const CHAIN = [0x3f7fc4, 0xe08a2c, 0x3fa36b, 0xc95a8c, 0x7a62b8, 0xd9b52e, 0x2f9aa0, 0xc4553f, 0x8a98a8, 0x8f6b48];
const hue = f => { const k = n => { const x = (n + f * 12) % 12; return Math.round(255 * (.5 - .42 * Math.max(-1, Math.min(x - 3, 9 - x, 1)))); }; return k(0) << 16 | k(8) << 8 | k(4); };
/* the same file column holds B-factors in crystal structures and pLDDT in predictions */
function guessKind(text, res) {
  const head = text.slice(0, 20000); if (/_ma_qa_metric|_ma_model|alphafold|boltz|esmfold|colabfold|chai-1|rosettafold/i.test(head)) return 'plddt';
  if (/^EXPDTA|^CRYST1|^_exptl\.|^_refine\.|^_cell\.length_a/m.test(text)) return 'bfactor';
  const aa = res.filter(r => r.kind === 'aa'), hi = aa.reduce((m, r) => Math.max(m, r.b), 0), flat = aa.filter(r => r.atoms.every(a => Math.abs(a.b - r.b) < .011)).length; return hi <= 100 && hi > 0 && flat > aa.length * .9 ? 'plddt' : 'bfactor';
}
function bRange(M) { if (M.range) return M.range; const b = M.poly.map(r => r.b).sort((a, c) => a - c), q = f => b.length ? b[Math.round((b.length - 1) * f)] : 0, lo = q(.05), hi = q(.95); return M.range = [lo, hi > lo ? hi : lo + 1]; }
const KD = { ILE: 4.5, VAL: 4.2, LEU: 3.8, PHE: 2.8, CYS: 2.5, MET: 1.9, MSE: 1.9, ALA: 1.8, GLY: -.4, THR: -.7, SER: -.8, TRP: -.9, TYR: -1.3, PRO: -1.6, HIS: -3.2, GLU: -3.5, GLN: -3.5, ASP: -3.5, ASN: -3.5, LYS: -3.9, ARG: -4.5 };
const blend = (a, b, t) => [16, 8, 0].reduce((v, k) => v | Math.round((a >> k & 255) * (1 - t) + (b >> k & 255) * t) << k, 0);
/* Kyte-Doolittle: orange hates water, white is neutral, blue likes it */
const hydro = r => { const k = KD[r.resn]; return k == null ? 0x9aa7b4 : blend(0xf5f3ee, k > 0 ? 0xd2691e : 0x2b7bb9, Math.abs(k) / 4.5); };
function scheme(M, mode) {
  if (mode === 'hydrophobicity') return hydro;
  if (mode === 'bfactor') { const [lo, hi] = bRange(M); return r => { const t = Math.max(0, Math.min(1, (r.b - lo) / (hi - lo))) * 2 - 1; return blend(0xf5f3ee, t > 0 ? 0xc0392b : 0x2f6db5, Math.abs(t)); }; }
  if (typeof mode === 'function') return r => mode(r);
  const ch = [...new Set(M.res.map(r => r.chain))], pos = new Map(M.poly.map((r, i) => [r, i / Math.max(1, M.poly.length - 1)]));
  if (typeof mode === 'number') return () => mode;
  if (mode === 'plddt') { const top = M.poly.reduce((a, r) => Math.max(a, r.b), 0), k = M.scale = top <= 1 ? 100 : 1; return r => { const b = r.b * k; return b > 90 ? 0x0053d6 : b > 70 ? 0x65cbf3 : b > 50 ? 0xffdb13 : 0xff7d45; }; }
  if (mode === 'spectrum') return r => hue(.67 * (1 - (pos.has(r) ? pos.get(r) : .5)));
  if (mode === 'ss') return r => r.ss === 'H' ? 0xd2557a : r.ss === 'E' ? 0xe5b93a : 0x9aa7b4;
  return r => CHAIN[ch.indexOf(r.chain) % CHAIN.length];
}
/* ───── WebGL ───── */
const VS = 'attribute vec3 p;attribute vec3 n;attribute vec4 c;attribute float r;uniform mat4 M,P;uniform vec4 F;varying vec3 vn,vp,vc;varying float vr,vf;void main(){vec4 q=M*vec4(p,1.);vp=q.xyz;vn=mat3(M)*n;vc=c.rgb;vr=r;vf=clamp((-q.z-F.x)/F.y,0.,1.)*F.z;gl_Position=P*q;}';
const FS = 'precision highp float;varying vec3 vn,vp,vc;varying float vr,vf;uniform vec3 bg;uniform float sel,pick,op;void main(){if(pick>.5){float i=floor(vr+.5)+1.;gl_FragColor=vec4(mod(i,256.),mod(floor(i/256.),256.),floor(i/65536.),255.)/255.;return;}vec3 N=normalize(vn),E=normalize(-vp);if(dot(N,E)<0.)N=-N;float d=max(dot(N,normalize(vec3(.35,.6,.8))),0.),f=max(dot(N,E),0.);vec3 c=vc;if(abs(vr-sel)<.5)c=mix(c,vec3(1.,.82,.25),.8);c=c*(.42+.62*d+.08*f)+vec3(.22)*pow(max(dot(reflect(-E,N),normalize(vec3(.35,.6,.8))),0.),28.);c*=.72+.28*smoothstep(0.,.45,f);gl_FragColor=vec4(mix(c,bg,vf),op);}';
const hex = c => typeof c === 'number' ? c : /^#?[0-9a-f]{6}$/i.test(c || '') ? parseInt(String(c).replace('#', ''), 16) : null;
function create(el, opt) {
  opt = opt || {}; const cv = document.createElement('canvas'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none'; if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  const tags = document.createElement('div'); tags.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;font:600 12px sans-serif'; el.append(cv, tags);
  const attr = { antialias: true, alpha: true, powerPreference: 'high-performance' }, gl = cv.getContext('webgl', attr); if (!gl) { cv.remove(); tags.remove(); throw new Error('WebGL is off in this browser'); }
  let S = null, prog, U, buf, model = null, L = {}, vis = { ribbon: true, sticks: 'none', surface: false, opacity: 1, ligands: true, water: false }, modes = { chosen: opt.color || 'chain', pocket: opt.color || 'chain', water: 'chain', ligand: opt.color || 'chain', ribbon: opt.color || 'chain', sticks: opt.color || 'chain', surface: opt.color || 'chain' }, making = null, marked = new Set(), onhover = null, hoverAt = 0, hoverXY = null, slowPick = 0, spot = null, bg = hex(opt.background), W = 1, H = 1, dirty = false, raf = 0, dead = false, scale = 1, spin = 0, last = 0, slow = 0, sel = -1, idle = 0, onpick = null, busy = false;
  const cam = { q: [0, 0, 0, 1], d: 100, x: 0, y: 0, c: [0, 0, 0] };
  function setup() {
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; }; prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); 'pncr'.split('').forEach((a, i) => gl.bindAttribLocation(prog, i, a)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Shader failed: ' + gl.getProgramInfoLog(prog)); gl.useProgram(prog); U = {}; ['M', 'P', 'F', 'bg', 'sel', 'pick', 'op'].forEach(k => U[k] = gl.getUniformLocation(prog, k)); gl.getExtension('OES_element_index_uint'); gl.enable(gl.DEPTH_TEST); 
  }
  /* a layer is one mesh with its own buffers: ribbon, sticks or surface */
  function layer(name, m) {
    drop(name); if (!m || !m.ni) return; const b = {}, put = (k, d) => { b[k] = gl.createBuffer(); const t = k === 'i' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER; gl.bindBuffer(t, b[k]); gl.bufferData(t, d, gl.STATIC_DRAW); };
    put('p', m.p.subarray(0, m.nv * 3)); put('n', m.n.subarray(0, m.nv * 4)); put('r', m.r.subarray(0, m.nv)); put('i', m.i.subarray(0, m.ni)); b.c = gl.createBuffer(); L[name] = { m, b }; paint(name);
  }
  function drop(name) { const l = L[name]; if (l) Object.values(l.b).forEach(b => gl.deleteBuffer(b)); delete L[name]; }
  function upload() { const old = L; L = {}; for (const k in old) layer(k, old[k].m); }
  function paint(name) { /* colours live in their own buffer, so this never rebuilds shape */
    const l = L[name]; if (!l || !S) return; const m = l.m, f = scheme(S, modes[name]), rc = S.res.map(r => { if (marked.has(r)) return 0xe0118a; const v = hex(f(r)); return v == null ? 0x9aa7b4 : v; }), c = new Uint8Array(m.nv * 4); for (let k = 0; k < m.nv; k++) { const v = m.e[k] ? ECOL[m.e[k]] : rc[m.r[k]]; c[k * 4] = v >> 16; c[k * 4 + 1] = v >> 8 & 255; c[k * 4 + 2] = v & 255; c[k * 4 + 3] = 255; }
    gl.bindBuffer(gl.ARRAY_BUFFER, l.b.c); gl.bufferData(gl.ARRAY_BUFFER, c, gl.STATIC_DRAW); ask();
  }
  function put(l) { const a = (k, i, n, t, z) => { gl.bindBuffer(gl.ARRAY_BUFFER, l.b[k]); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, z, 0, 0); }; a('p', 0, 3, gl.FLOAT, false); a('n', 1, 4, gl.BYTE, true); a('c', 2, 4, gl.UNSIGNED_BYTE, true); a('r', 3, 1, gl.FLOAT, false); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, l.b.i); gl.drawElements(gl.TRIANGLES, l.m.ni, gl.UNSIGNED_INT, 0); }
  function makeSticks() {
    const k = vis.sticks; if (!S || k === 'none' || !k) return drop('sticks'); const m = new Mesh(4096, 8192), at = [];
    for (const r of S.poly) { if (typeof k === 'function' && !k(r)) continue; const side = k === 'side' && r.kind === 'aa'; for (const a of r.atoms) if (!side || !/^(N|C|O|OXT)$/.test(a.atom)) at.push(a); }
    sticks(m, at, true, 'stick'); layer('sticks', m);
  }
  function makeWater() { if (!S || !vis.water) return drop('water'); if (L.water) return; const m = new Mesh(2048, 4096); S.res.forEach(r => { if (r.kind === 'water') ball(m, r.atoms[0], .32, 3, BALL_LOW); }); layer('water', m); }
  /* look at a point from whichever side has the least protein in the way */
  function openSide(c, skip) {
    const near = [].concat(...S.poly.filter(r => !skip.has(r)).map(r => ['N', 'CA', 'C'].map(k => r.at[k]).filter(Boolean))).map(a => sub(V(a), c)).filter(a => dot(a, a) < 400 && dot(a, a) > 1); let best = [0, 0, 1], low = 1e9;
    for (let i = 0; i < 160; i++) { const z = 1 - 2 * (i + .5) / 160, a = i * 2.39996, w = Math.sqrt(1 - z * z), D = [w * Math.cos(a), w * Math.sin(a), z]; let n = 0; for (const p of near) { const h = dot(p, D); if (h > 0) { const o = dot(p, p) - h * h; if (o < 36) n += 1 - o / 36; } } if (n < low) { low = n; best = D; } }
    const ax = crs(best, [0, 0, 1]), w = 1 + best[2], l = Math.hypot(ax[0], ax[1], ax[2], w); cam.q = l < 1e-6 ? [1, 0, 0, 0] : [ax[0] / l, ax[1] / l, ax[2] / l, w / l]; return best;
  }
  function makeSurface() {
    if (!S || !vis.surface || L.surface) return Promise.resolve(true); if (making && making.S === S) return making.job; const mine = S;
    const job = surfaceAsync(S).then(m => { if (making && making.S === mine) making = null; if (dead || S !== mine) return false; layer('surface', m); ask(); return true; }, e => { if (making && making.S === mine) making = null; throw e; }); making = { S: mine, job }; return job;
  }
  const mats = () => { const [x, y, z, w] = cam.q, R = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)], c = cam.c, t = k => -(R[k] * c[0] + R[3 + k] * c[1] + R[6 + k] * c[2]);
    const M = [R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, t(0) + cam.x, t(1) + cam.y, t(2) - cam.d, 1], f = 1 / Math.tan(.26), rad = S ? S.radius * 2.2 : 10, n = Math.max(1, S && S.close ? cam.d - S.slab : cam.d - rad), g = cam.d + rad; return { M, P: [f * H / W, 0, 0, 0, 0, f, 0, 0, 0, 0, (g + n) / (n - g), -1, 0, 0, 2 * g * n / (n - g), 0] }; };
  function size(k) { const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
  function draw(pick, k) {
    if (gl.isContextLost()) return; if (pick) gl.viewport(-pick[0], -pick[1], W, H); else { size(k || Math.min(root.devicePixelRatio || 1, 2) * (busy ? scale : 1)); gl.viewport(0, 0, cv.width, cv.height); } const b = bg == null ? [0, 0, 0] : [bg >> 16, bg >> 8 & 255, bg & 255].map(v => v / 255); if (pick) gl.clearColor(0, 0, 0, 0); else gl.clearColor(b[0], b[1], b[2], bg == null ? 0 : 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); if (!S) return;
    const m = mats(), R = S.radius; gl.uniformMatrix4fv(U.M, false, m.M); gl.uniformMatrix4fv(U.P, false, m.P); gl.uniform4f(U.F, cam.d - R * .3, R * 1.5, bg == null ? 0 : .55, 0); gl.uniform3f(U.bg, b[0], b[1], b[2]); gl.uniform1f(U.sel, sel); gl.uniform1f(U.pick, pick ? 1 : 0); gl.uniform1f(U.op, 1);
    if (L.ribbon && vis.ribbon) put(L.ribbon); if (L.ligand && vis.ligands) put(L.ligand); if (L.pocket) put(L.pocket); if (L.chosen) put(L.chosen); if (L.water && vis.water) put(L.water); if (L.sticks) put(L.sticks);
    if (L.surface && vis.surface && !S.close) { /* the skin only gets in the way of a metal close-up */ const see = vis.opacity < .99 && !pick;
      if (see) { /* depth first, then colour: only the nearest skin shows, so no sorting is needed */ gl.colorMask(false, false, false, false); put(L.surface); gl.colorMask(true, true, true, true); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(U.op, vis.opacity); }
      put(L.surface); if (see) { gl.disable(gl.BLEND); gl.depthFunc(gl.LESS); } }
    if (!pick) label(m);
  }
  function project(a, m) { const M = m.M, P = m.P, x = M[0] * a.x + M[4] * a.y + M[8] * a.z + M[12], y = M[1] * a.x + M[5] * a.y + M[9] * a.z + M[13], z = M[2] * a.x + M[6] * a.y + M[10] * a.z + M[14]; return [(P[0] * x / -z + 1) / 2 * W, (1 - P[5] * y / -z) / 2 * H, z]; }
  function label(m) { const on = S.showSites && cam.d < S.radius * 3; tags.style.display = on ? '' : 'none'; if (!on) return; [...tags.children].forEach((t, i) => { const s = S.sites[i]; t.style.display = s.metal.res === S.siteOf ? '' : 'none'; const p = project({ x: s.metal.x * .35 + s.atom.x * .65, y: s.metal.y * .35 + s.atom.y * .65, z: s.metal.z * .35 + s.atom.z * .65 }, m); t.style.transform = 'translate(' + p[0] + 'px,' + p[1] + 'px) translate(-50%,-50%)'; }); }
  function ask() { dirty = true; if (!raf && !dead) raf = requestAnimationFrame(tick); }
  function tick(now) {
    raf = 0; if (dead) return; const dt = now - last; last = now; if (spin) { turn(0, Math.min(dt, 60) * .0006 * spin); dirty = true; }
    if (busy && dt < 250) { slow = slow * .8 + dt * .2; if (slow > 26 && scale > .5) { scale = Math.max(.5, scale - .12); slow = 17; } }
    if (dirty) { dirty = false; draw(); v.frames++; } if (spin && !document.hidden && cv.offsetParent !== null) raf = requestAnimationFrame(tick); else if (spin) setTimeout(ask, 500);
  }
  const mul = (a, b) => { const q = [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]], l = Math.hypot(...q); return q.map(x => x / l); };
  function turn(ax, ay) { const t = Math.hypot(ax, ay); if (t) { const s = Math.sin(t / 2) / t; cam.q = mul([ax * s, ay * s, 0, Math.cos(t / 2)], cam.q); } }
  function active() { if (!busy) { busy = true; slow = 16; } clearTimeout(idle); idle = setTimeout(() => { busy = false; ask(); }, 180); ask(); }
  const zoom = f => { if (S) { cam.d = Math.max(6, Math.min(S.radius * 14, cam.d * f)); active(); } };
  function pickAt(x, y) {
    if (!S || gl.isContextLost()) return null; if (!spot) { const t = gl.createTexture(), z = gl.createRenderbuffer(); spot = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 1, 1); gl.bindFramebuffer(gl.FRAMEBUFFER, spot); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, spot); draw([Math.round(x), Math.round(H - y - 1)]); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return S.res[px[3] ? px[0] + px[1] * 256 + px[2] * 65536 - 1 : -1] || null;
  }
  const pts = new Map(); let moved = 0;
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 1) moved = 0; e.preventDefault(); });
  cv.addEventListener('pointermove', e => {
    const o = pts.get(e.pointerId); if (!o) { if (onhover && e.pointerType === 'mouse' && hoverAt >= 0) { const b = cv.getBoundingClientRect(); hoverXY = [e.clientX - b.left, e.clientY - b.top]; if (!hoverAt) hoverAt = setTimeout(() => { hoverAt = 0; if (dead || !hoverXY || pts.size) return; const t = performance.now(), hit = pickAt(...hoverXY), ms = performance.now() - t; slowPick = ms > 60 ? slowPick + 1 : 0; onhover(hit); if (slowPick > 2) hoverAt = -1; /* too slow on this machine: stop hovering, clicks still work */ }, 45); } return; } const dx = e.clientX - o[0], dy = e.clientY - o[1]; moved += Math.abs(dx) + Math.abs(dy); const px = cam.d * 2 * Math.tan(.26) / H;
    if (pts.size === 2) { const other = [...pts].find(([k]) => k !== e.pointerId)[1], a = Math.hypot(o[0] - other[0], o[1] - other[1]), b = Math.hypot(e.clientX - other[0], e.clientY - other[1]); cam.x += dx * px / 2; cam.y -= dy * px / 2; if (a && b) zoom(a / b); }
    else if (e.shiftKey || e.buttons & 6) { cam.x += dx * px; cam.y -= dy * px; } else turn(dy * .008, dx * .008); pts.set(e.pointerId, [e.clientX, e.clientY]); active(); });
  const up = e => { if (!pts.delete(e.pointerId) || pts.size || e.type !== 'pointerup' || moved > 5) return; const b = cv.getBoundingClientRect(), r = pickAt(e.clientX - b.left, e.clientY - b.top); if (onpick) onpick(r, e); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', () => { hoverXY = null; if (onhover) onhover(null); }); cv.addEventListener('contextmenu', e => e.preventDefault()); cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * .0022)); }, { passive: false });
  cv.addEventListener('webglcontextlost', e => e.preventDefault()); cv.addEventListener('webglcontextrestored', () => { spot = null; setup(); upload(); });
  function measure() { const w = el.clientWidth, h = el.clientHeight; if (w && h) { W = w; H = h; } ask(); } const ro = new ResizeObserver(measure); ro.observe(el);
  const v = {
    frames: 0, canvas: cv,
    load(text, fmt) { S = build(text, fmt); model = S; sel = -1; if (hoverAt < 0) hoverAt = 0; slowPick = 0; marked = new Set(); drop('chosen'); tags.textContent = ''; S.sites.slice(0, 60).forEach(s => { const t = document.createElement('span'); t.textContent = s.d.toFixed(2) + ' Å'; t.style.cssText = 'position:absolute;left:0;top:0;padding:0 4px;border-radius:3px;background:rgba(20,30,42,.8);color:#fff'; tags.append(t); }); S.sites = S.sites.slice(0, 60); drop('surface'); drop('water'); drop('pocket'); layer('ribbon', S.mesh); layer('ligand', S.ligand); makeSticks(); makeWater(); makeSurface().catch(() => {}); v.fit(); return { residues: S.poly.length, atoms: S.res.reduce((a, r) => a + r.atoms.length, 0), triangles: (S.mesh.ni + S.ligand.ni) / 3, sites: S.sites.length }; },
    /* part: 'ribbon', 'sticks' or 'surface'; leave it out to colour everything */
    color(m, part) { for (const k of part ? [part] : ['ribbon', 'sticks', 'surface']) { modes[k] = m; paint(k); if (k === 'ribbon') { modes.ligand = modes.pocket = modes.chosen = modes.water = m; paint('ligand'); paint('pocket'); paint('chosen'); } } return v; },
    /* show({ribbon, sticks: 'none' | 'side' | 'all' | residue => true, surface, opacity}); resolves once a new surface is ready */
    show(o) { const was = vis.sticks; Object.assign(vis, o); if (vis.sticks !== was) makeSticks(); makeWater(); ask(); return makeSurface(); }, shown: () => Object.assign({}, vis), hasSurface: () => !!L.surface, closeUp: () => !!(S && S.close), background(c) { bg = hex(c); ask(); return v; }, onPick(f) { onpick = f; return v; }, onHover(f) { onhover = f; return v; },
    /* colour a set of residues, optionally with their side chains drawn */
    mark(list, side) { marked = new Set(list || []); Object.keys(L).forEach(paint); if (side && marked.size) { const m = new Mesh(2048, 8192), at = []; marked.forEach(r => r.atoms.forEach(a => { if (r.kind !== 'aa' || !/^(N|C|O|OXT)$/.test(a.atom)) at.push(a); })); sticks(m, at, true, 'stick'); layer('chosen', m); } else drop('chosen'); ask(); return v; },
    fit() { if (S) { cam.c = S.center.slice(); cam.x = cam.y = 0; cam.q = [0, 0, 0, 1]; cam.d = S.radius / Math.sin(.26) / Math.min(1, W / H) * 1.02; S.showSites = S.close = false; drop('pocket'); ask(); } return v; },
    focusSite(k) { const s = S && S.sites[k || 0]; if (!s) return false; v.focus(s.metal.res); return true; },
    /* zoom to a ligand, metal or residue and show the side chains touching it; returns those residues */
    focus(r) {
      const own = new Set([].concat(r || [])); if (Array.isArray(r)) r = r.length > 1 ? { atoms: [].concat(...r.map(q => q.atoms)), kind: 'many' } : r[0]; if (!S || !r) return []; const mine = S.sites.filter(s => s.metal.res === r), c = mine.length ? V(mine[0].metal) : [0, 1, 2].map(k => r.atoms.reduce((t, a) => t + V(a)[k], 0) / r.atoms.length), size = r.atoms.reduce((m, a) => Math.max(m, Math.hypot(...sub(V(a), c))), 0);
      const by = S.res.filter(q => !own.has(q) && q.kind !== 'water' && (own.size > 1 || d2(q.atoms[0], r.atoms[0]) < 1600) && q.atoms.some(a => r.atoms.some(b => d2(a, b) < (mine.length && r.atoms.length < 5 ? 7.84 : 16)))), m = new Mesh(2048, 8192), side = q => q.atoms.filter(a => q.kind !== 'aa' || !/^(N|C|O|OXT)$/.test(a.atom));
      if (own.size < 13) sticks(m, [].concat(...by.filter(q => q.kind === 'aa').map(side), r.kind === 'aa' ? r.atoms : []), true, 'stick'); layer('pocket', m);
      cam.c = c; cam.x = cam.y = 0; const face = openSide(c, own); /* cut just in front of the ligand */ S.slab = Math.max(mine.length && size < 1 ? 9 : 5, r.atoms.reduce((m, a) => Math.max(m, dot(sub(V(a), c), face)), 0) + 3.5); S.siteOf = r; cam.d = Math.max(27, 17 + size * 2.5) / Math.min(1, W / H * 1.1); S.showSites = mine.length > 0; S.close = true; ask(); return by;
    },
    centre(r) { if (S && r) { const a = r.at.CA || r.atoms[0]; cam.c = V(a); cam.x = cam.y = 0; ask(); } }, colours: m => { const f = S ? scheme(S, m) : () => 0; return r => hex(f(r)); }, kind: () => S && S.kind, range: () => S && bRange(S), sites: () => S ? S.sites : [], polymer: () => S ? S.poly : [],
    spin(on) { spin = on === false ? 0 : +on || 1; last = performance.now(); ask(); return v; }, select(r) { sel = r ? r.i : -1; ask(); }, residues: () => model ? model.res : [], clear() { S = model = null; ['ribbon', 'ligand', 'sticks', 'surface', 'pocket', 'water', 'chosen'].forEach(drop); tags.textContent = ''; ask(); return v; },
    png(w, h) { const a = [W, H, cam.d]; if (w && h && S) { cam.d *= Math.min(1, W / H) / Math.min(1, w / h); W = w; H = h; } draw(false, w ? 1 : 0); const u = cv.toDataURL('image/png'); [W, H, cam.d] = a; ask(); return u; }, resize() { measure(); return v; },
    dispose() { dead = true; cancelAnimationFrame(raf); clearTimeout(idle); ro.disconnect(); const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); cv.remove(); tags.remove(); }
  };
  setup(); measure(); return v;
}
/* one hidden viewer makes every card picture, so a big library uses one WebGL context */
let shot = null; function snapshot(text, fmt, o) { o = Object.assign({ width: 480, height: 320, color: 'chain' }, o); if (!shot) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:-9999px;top:0;width:480px;height:320px'; document.body.append(d); shot = create(d); } shot.background(o.background == null ? null : o.background); shot.load(text, fmt); shot.color(o.color); const u = shot.png(o.width, o.height); shot.clear(); return u; }
/* ───── the 3Dmol calls lab-notes and the student portal make ───── */
function shim() {
  const read = c => { if (!c) return null; if (typeof c.colorfunc === 'function') return r => c.colorfunc((r.at.CA || r.atoms[0])); const s = c.colorscheme; if (s && s.prop === 'b' || s === 'b') return 'plddt'; if (typeof s === 'string') return /hydro/i.test(s) ? 'hydrophobicity' : /spectrum/i.test(s) ? 'spectrum' : /ss/i.test(s) ? 'ss' : 'chain'; if (c.color === 'spectrum') return 'spectrum'; return hex(c.color); };
  return { __ribbon: true, SurfaceType: { VDW: 1, MS: 2, SAS: 3, SES: 4 }, createViewer(t, cfg) {
    const el = typeof t === 'string' ? document.getElementById(t) : t && t.jquery ? t[0] : t, v = create(el, { background: cfg && cfg.backgroundColor }); let atoms = [], extra = [];
    const fits = (s, a) => ['chain', 'resi', 'resn', 'atom', 'elem'].every(k => s[k] == null || [].concat(s[k]).map(String).includes(String(a[k]))) && (s.hetflag == null || s.hetflag === a.het);
    /* a style for everything sets the layers; a style for a few residues adds sticks to them. Ligands always draw */
    const style = (s, y, fresh) => { if (s.hetflag || WATER.test(s.resn || '')) return api; const whole = !Object.keys(s).length, c = y.cartoon && whole ? read(y.cartoon) : null, k = y.stick && whole ? read(y.stick) : null; if (c != null) v.color(c, 'ribbon'); if (k != null) v.color(k, 'sticks');
      if (whole) { extra = []; const now = v.shown(); v.show({ ribbon: !!y.cartoon || !fresh && now.ribbon, sticks: y.stick ? 'all' : fresh ? 'none' : now.sticks }); } else if (y.stick && v.shown().sticks !== 'all') { extra.push(s); const e = extra.slice(); v.show({ sticks: r => e.some(q => r.atoms.some(a => fits(q, a))) }); } return api; };
    const api = { ribbon: v, addModel(x, f) { v.load(x, f); atoms = [].concat(...v.residues().map(r => r.atoms)); return M; }, getModel: () => M, setStyle(s, y) { if (y === undefined) { y = s; s = {}; } return style(s || {}, y || {}, true); }, addStyle(s, y) { if (y === undefined) { y = s; s = {}; } return style(s || {}, y || {}, false); },
      addSurface(t, y, s) { y = y || {}; const c = read(y); if (c != null) v.color(c, 'surface'); if (s && Object.keys(s).length) console.warn('ribbon.js: addSurface covers the whole protein, not a selection'); return v.show({ surface: true, opacity: y.opacity == null ? 1 : y.opacity }); }, removeAllSurfaces: () => (v.show({ surface: false }), api), removeSurface: () => (v.show({ surface: false }), api), render: () => (v.resize(), api), zoomTo: () => (v.fit(), api), resize: () => (v.resize(), api), clear: () => (v.clear(), api), removeAllModels: () => (v.clear(), api), pngURI: () => v.png(), spin: a => (v.spin(a === false ? false : 1), api), setBackgroundColor: c => (v.background(c), api), selectedAtoms: s => M.selectedAtoms(s), dispose: () => v.dispose() };
    const M = { selectedAtoms: s => atoms.filter(a => !s || fits(s, a)), setStyle: (a, b) => api.setStyle(a, b) };
    return new Proxy(api, { get(o, k) { if (k in o || typeof k === 'symbol' || k === 'then') return o[k]; console.warn('ribbon.js: 3Dmol call "' + String(k) + '" is not supported and was skipped'); return () => api; } });
  } };
}
root.Ribbon = { create, snapshot, build, shim, hydrophobicity: KD, _surface: S => surfaceMesh(...(q => [q.xyz, q.rad, CELLS])(surfaceInput(S))), version: 4 };
})(typeof window !== 'undefined' ? window : globalThis);
