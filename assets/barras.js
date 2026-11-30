/* v3.66.0 — Leitura de código de barras pela câmera (Code 128, o das etiquetas) + QR.
 * Usa o BarcodeDetector do navegador quando existe e, se não, um leitor Code 128 próprio (funciona em qualquer navegador com câmera).
 * rdEscanearBarras({ titulo, onCodigo: async code => 'mensagem' }) abre a câmera em tela cheia e fica lendo em sequência. */
(function () {
  const TAB = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ').map(s => s.split('').map(Number));
  function casa(r) {                       // 6 larguras -> {v, err}
    let T = 0; for (let i = 0; i < 6; i++) T += r[i]; if (T < 6) return { v: -1, err: 9 };
    let best = -1, be = 9;
    for (let v = 0; v < TAB.length; v++) { const p = TAB[v]; let e = 0; for (let i = 0; i < 6; i++) { const d = r[i] * 11 / T - p[i]; e += d * d; } if (e < be) { be = e; best = v; } }
    return { v: best, err: be };
  }
  function texto(codes) {                   // codes: [start, ...dados] (sem checksum/stop)
    let set = codes[0] === 105 ? 'C' : codes[0] === 103 ? 'A' : 'B', out = '', shift = false;
    for (let i = 1; i < codes.length; i++) {
      const v = codes[i];
      if (set === 'C') { if (v < 100) out += String(v).padStart(2, '0'); else if (v === 100) set = 'B'; else if (v === 101) set = 'A'; else if (v !== 102) return null; }
      else {
        const sA = shift ? (set === 'A' ? 'B' : 'A') : set; shift = false;
        if (v < 96) out += sA === 'A' ? (v < 64 ? String.fromCharCode(v + 32) : String.fromCharCode(v - 64)) : String.fromCharCode(v + 32);
        else if (v === 98) shift = true; else if (v === 99) set = 'C'; else if (v === 100) set = 'B'; else if (v === 101) set = 'A'; else if (v !== 102) return null;
      }
    }
    return out;
  }
  function valida(codes, chk) {            // codes inclui start
    let s = codes[0]; for (let i = 1; i < codes.length; i++) s += codes[i] * i;
    return s % 103 === chk;
  }
  function dec1(runs) {                     // sentido normal: start ... checksum stop
    const TOL = 1.3;
    for (let i = 0; i + 13 < runs.length; i++) {
      const m = casa(runs.slice(i, i + 6)); if (m.err > TOL || m.v < 103 || m.v > 105) continue;
      const codes = [m.v]; let pos = i + 6, ok = false;
      while (pos + 6 <= runs.length) {
        const g = casa(runs.slice(pos, pos + 6)); if (g.err > TOL) break;
        if (g.v === 106) { ok = true; break; }
        codes.push(g.v); pos += 6;
      }
      if (!ok || codes.length < 3) continue;
      const chk = codes.pop(); if (!valida(codes, chk)) continue;
      const t = texto(codes); if (t) return t;
    }
    return '';
  }
  function decRuns(runs) { return dec1(runs) || dec1(runs.slice().reverse()); }   // 2ª tentativa: etiqueta de cabeça para baixo
  function linhaRuns(lum, w, off) {
    let mn = 255, mx = 0; for (let x = 0; x < w; x++) { const v = lum[off + x]; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (mx - mn < 40) return null;
    const th = (mn + mx) / 2, runs = []; let dark = lum[off] < th, len = 0, started = false;
    for (let x = 0; x < w; x++) {
      const d = lum[off + x] < th;
      if (d === dark) len++; else { if (started || dark) { started = true; runs.push(len); } len = 1; dark = d; }
    }
    runs.push(len);
    return runs[0] !== undefined ? (started ? runs : null) : null;
  }
  /** Lê um frame (ImageData). Varre várias linhas horizontais. */
  function lerFrame(img) {
    const w = img.width, h = img.height, d = img.data, lum = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) lum[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    for (const f of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82]) {
      const y = Math.min(h - 1, Math.floor(h * f));
      for (const dy of [0, 1, -1]) {
        const yy = Math.max(0, Math.min(h - 1, y + dy)), runs = linhaRuns(lum, w, yy * w);
        if (!runs || runs.length < 20) continue;
        const t = decRuns(runs); if (t) return t;
      }
    }
    return '';
  }
  window.rdLerCode128 = lerFrame;

  let aberto = false;
  window.rdEscanearBarras = async function (opt) {
    if (aberto) return; aberto = true;
    opt = opt || {};
    if (!document.getElementById('rdBarStyle')) {
      const st = document.createElement('style'); st.id = 'rdBarStyle';
      st.textContent = '#rdBar{position:fixed;inset:0;z-index:99999;background:rgba(3,8,18,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px}#rdBar video{width:min(100%,560px);max-height:55vh;border-radius:16px;background:#000;object-fit:cover}#rdBar .rdb-mira{position:absolute;pointer-events:none}#rdBar .rdb-st{color:#e6eefb;font-size:15px;text-align:center;max-width:560px;min-height:44px}#rdBar .rdb-st.ok{color:#34d399}#rdBar .rdb-st.err{color:#fbbf24}#rdBar .rdb-acoes{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}#rdBar .rdb-man{display:flex;gap:8px}#rdBar input{padding:10px;border-radius:10px;border:1px solid #31425e;background:#0b1424;color:#fff;min-width:180px}';
      document.head.appendChild(st);
    }
    const box = document.createElement('div'); box.id = 'rdBar'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    box.innerHTML = '<h2 style="color:#fff;margin:0;font-size:18px"></h2><div style="position:relative;width:min(100%,560px)"><video playsinline muted></video><div class="rdb-mira" style="inset:30% 8%;border:2px solid #60a5fa;border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.25)"></div></div><div class="rdb-st">Iniciando a câmera…</div><div class="rdb-man"><input placeholder="ou digite o código" inputmode="text" autocapitalize="characters"><button type="button" class="button ghost">Usar</button></div><div class="rdb-acoes"><button type="button" class="button primary" data-ok>Concluir</button></div>';
    box.querySelector('h2').textContent = opt.titulo || 'Escanear etiqueta';
    document.body.appendChild(box);
    const video = box.querySelector('video'), st = box.querySelector('.rdb-st'), inp = box.querySelector('input');
    let stream = null, timer = null, vivo = true, ultimo = '', ocupado = false, n = 0, vazios = 0;
    const say = (t, c) => { st.textContent = t; st.className = 'rdb-st ' + (c || ''); };
    const fechar = () => { vivo = false; clearTimeout(timer); if (stream) stream.getTracks().forEach(t => t.stop()); box.remove(); aberto = false; document.removeEventListener('keydown', esc); if (opt.onFim) try { opt.onFim(n); } catch (e) {} };
    const esc = ev => { if (ev.key === 'Escape') fechar(); };
    document.addEventListener('keydown', esc);
    box.querySelector('[data-ok]').onclick = fechar;
    const tratar = async code => {
      code = String(code || '').trim(); if (!code || ocupado) return;
      if (code === ultimo) return;   // segurando a câmera na mesma etiqueta: um bip só (tire a câmera da etiqueta para ler de novo)
      ultimo = code; ocupado = true;
      try { if (navigator.vibrate) navigator.vibrate(60); const msg = await opt.onCodigo(code); n++; say(msg || ('Lido: ' + code), 'ok'); }
      catch (e) { say(e.message || 'Não foi possível usar esse código.', 'err'); }
      finally { ocupado = false; }
    };
    box.querySelector('.rdb-man button').onclick = () => { const v = inp.value; inp.value = ''; ultimo = ''; tratar(v); };
    inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); box.querySelector('.rdb-man button').click(); } });
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Câmera indisponível (precisa de HTTPS).');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
      let det = null;
      try { if ('BarcodeDetector' in window) { const f = await BarcodeDetector.getSupportedFormats(); const w = ['code_128', 'qr_code', 'ean_13', 'code_39'].filter(x => f.includes(x)); if (w.includes('code_128')) det = new BarcodeDetector({ formats: w }); } } catch (e) { det = null; }
      const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
      say('Aponte para o código de barras da etiqueta. Mantenha na faixa azul.');
      const ciclo = async () => {
        if (!vivo) return;
        try {
          if (video.videoWidth) {
            let code = '';
            if (det) { const r = await det.detect(video); code = (r[0] && r[0].rawValue) || ''; }
            if (!code) {
              const W = Math.min(1280, video.videoWidth), H = Math.round(W * video.videoHeight / video.videoWidth);
              cv.width = W; cv.height = H; cx.drawImage(video, 0, 0, W, H); code = lerFrame(cx.getImageData(0, 0, W, H));
            }
            if (code) { vazios = 0; await tratar(code); } else if (++vazios >= 5) ultimo = '';
          }
        } catch (e) { /* frame ruim: tenta o próximo */ }
        timer = setTimeout(ciclo, 220);
      };
      ciclo();
    } catch (e) { say('Câmera indisponível: ' + (e.message || e) + '. Digite o código abaixo.', 'err'); }
  };
})();
