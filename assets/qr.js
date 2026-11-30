/* v3.67.0 — gerador de QR Code (modo byte, correção M, versões 1–10). Sem dependências. window.rdQrMatriz(texto) / window.rdQrSvg(texto) */
(function () {
  'use strict';
  // [ec por bloco, nº blocos g1, dados g1, nº blocos g2, dados g2] — nível M
  const EC = [null, [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0], [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  const ALIN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const EXP = new Array(512), LOG = new Array(256);
  (function () { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
  const gmul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;
  function rs(dados, n) {
    let g = [1];
    for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], EXP[i]); } g = ng; }
    const r = new Array(n).fill(0);
    for (const d of dados) { const f = d ^ r[0]; r.shift(); r.push(0); if (f) for (let j = 0; j < n; j++) r[j] ^= gmul(g[j + 1], f); }
    return r;
  }
  function bch(v, poly, bitsPoly) { let r = v; const sh = bitsPoly - 1; r <<= sh; for (let i = 31; i >= bitsPoly - 1; i--) if (r & (1 << i)) r ^= poly << (i - (bitsPoly - 1)); return (v << sh) | r; }
  const MASC = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];
  function montar(texto) {
    const bytes = Array.from(new TextEncoder().encode(String(texto)));
    let v = 1; for (; v <= 10; v++) { const e = EC[v]; const cap = e[1] * e[2] + e[3] * e[4]; if (bytes.length + (v < 10 ? 2 : 3) <= cap) break; }
    if (v > 10) throw new Error('Texto longo demais para o QR');
    const e = EC[v], totalDados = e[1] * e[2] + e[3] * e[4];
    const bits = []; const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, totalDados * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const cw = []; for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; cw.push(b); }
    for (let p = 0; cw.length < totalDados; p++) cw.push(p % 2 ? 0x11 : 0xec);
    const blocos = []; let pos = 0;
    for (let i = 0; i < e[1] + e[3]; i++) { const n = i < e[1] ? e[2] : e[4]; blocos.push(cw.slice(pos, pos + n)); pos += n; }
    const ecs = blocos.map(b => rs(b, e[0]));
    const fin = []; const maxd = Math.max(e[2], e[4]);
    for (let i = 0; i < maxd; i++) blocos.forEach(b => { if (i < b.length) fin.push(b[i]); });
    for (let i = 0; i < e[0]; i++) ecs.forEach(b => fin.push(b[i]));
    const N = 17 + 4 * v;
    const M = Array.from({ length: N }, () => new Array(N).fill(null)); const F = Array.from({ length: N }, () => new Array(N).fill(false));
    const set = (r, c, val) => { if (r >= 0 && c >= 0 && r < N && c < N) { M[r][c] = val; F[r][c] = true; } };
    const loc = (r0, c0) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) { const d = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6)) || (r >= 2 && r <= 4 && c >= 2 && c <= 4); set(r0 + r, c0 + c, d); } };
    loc(0, 0); loc(0, N - 7); loc(N - 7, 0);
    const al = ALIN[v]; for (const r of al) for (const c of al) { if ((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1] && al.length > 1 && false)) { if (!F[r][c]) { } } }
    for (const r of al) for (const c of al) { if (F[r][c]) continue; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1); }
    for (let i = 8; i < N - 8; i++) { if (!F[6][i]) set(6, i, i % 2 === 0); if (!F[i][6]) set(i, 6, i % 2 === 0); }
    set(N - 8, 8, true);
    for (let i = 0; i < 9; i++) { if (!F[8][i]) set(8, i, false); if (!F[i][8]) set(i, 8, false); }
    for (let i = 0; i < 8; i++) { if (!F[8][N - 1 - i]) set(8, N - 1 - i, false); if (!F[N - 1 - i][8]) set(N - 1 - i, 8, false); }
    if (v >= 7) { const vi = bch(v, 0x1f25, 13); for (let i = 0; i < 18; i++) { const b = ((vi >> i) & 1) === 1; set(Math.floor(i / 3), N - 11 + (i % 3), b); set(N - 11 + (i % 3), Math.floor(i / 3), b); } }
    const dbits = []; fin.forEach(b => { for (let i = 7; i >= 0; i--) dbits.push((b >> i) & 1); });
    const colocar = (mi) => {
      const R = M.map(l => l.slice()); let k = 0, subindo = true;
      for (let c = N - 1; c > 0; c -= 2) { if (c === 6) c--; for (let i = 0; i < N; i++) { const r = subindo ? N - 1 - i : i; for (let d = 0; d < 2; d++) { const cc = c - d; if (F[r][cc]) continue; let b = k < dbits.length ? dbits[k] === 1 : false; k++; if (MASC[mi](r, cc)) b = !b; R[r][cc] = b; } } subindo = !subindo; }
      const fmt = bch((0 << 3) | mi, 0x537, 11) ^ 0x5412; // nível M = 00
      const fb = i => ((fmt >> i) & 1) === 1;
      for (let i = 0; i < 15; i++) {
        const b = fb(i);
        if (i < 6) R[i][8] = b; else if (i < 8) R[i + 1][8] = b; else R[N - 15 + i][8] = b;
        if (i < 8) R[8][N - 1 - i] = b; else if (i < 9) R[8][15 - i] = b; else R[8][14 - i] = b;
      }
      R[N - 8][8] = true; return R;
    };
    const pena = (R) => {
      let p = 0;
      for (let t = 0; t < 2; t++) for (let a = 0; a < N; a++) { let run = 1; for (let b = 1; b < N; b++) { const x = t ? R[b][a] : R[a][b], y = t ? R[b - 1][a] : R[a][b - 1]; if (x === y) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
      for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++) if (R[r][c] === R[r][c + 1] && R[r][c] === R[r + 1][c] && R[r][c] === R[r + 1][c + 1]) p += 3;
      let esc = 0; R.forEach(l => l.forEach(x => { if (x) esc++; })); p += Math.floor(Math.abs(esc * 20 - N * N * 10) / (N * N)) * 10; return p;
    };
    let melhor = null, mp = 1e9; for (let mi = 0; mi < 8; mi++) { const R = colocar(mi); const p = pena(R); if (p < mp) { mp = p; melhor = R; } }
    return melhor;
  }
  window.rdQrMatriz = montar;
  window.rdQrSvg = function (texto, cls) {
    const R = montar(texto), N = R.length, q = 2; let d = '';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (R[r][c]) d += `M${c + q} ${r + q}h1v1h-1z`;
    return `<svg class="${cls || 'etq-qr'}" viewBox="0 0 ${N + 2 * q} ${N + 2 * q}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" aria-label="QR Code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  };
})();
