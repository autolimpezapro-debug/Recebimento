/* Recebimento Drilling — Biblioteca técnica de manutenção (v3.78.1). SÓ CONSULTA: óleos/fluidos e filtros por equipamento. */
'use strict';
const BIB = { d: null, aba: 'equip', eq: '', q: '', sub: '', fab: '', st: '', carregando: false };
const bibEl = id => document.getElementById(id);
const bibH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bibNorm = s => String(s ?? '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

async function bibliotecaInit() {
  if (BIB.d || BIB.carregando) { bibRender(); return; }
  BIB.carregando = true;
  const box = bibEl('bibBody'); if (box) box.innerHTML = '<p class="muted">Carregando a biblioteca…</p>';
  try {
    const r = await fetch('api.php?action=biblioteca_dados', { credentials: 'same-origin' }); const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Falha ao carregar');
    BIB.d = j; BIB.eq = BIB.eq || (j.equipamentos.find(e => e.sistemas.length && e.filtros.length) || j.equipamentos[0] || {}).chave || '';
  } catch (e) { if (box) box.innerHTML = `<p class="muted">${bibH(e.message)}</p>`; BIB.carregando = false; return; }
  BIB.carregando = false; bibRender();
}
function bibAba(a) { BIB.aba = a; bibRender(); }
function bibSet(k, v) { BIB[k] = v; bibRender(true); }

function bibRender(manterFoco) {
  const d = BIB.d, box = bibEl('bibBody'); if (!d || !box) return;
  document.querySelectorAll('[data-bib-aba]').forEach(b => b.classList.toggle('active', b.dataset.bibAba === BIB.aba));
  const foco = manterFoco && document.activeElement && document.activeElement.id; const pos = foco ? document.activeElement.selectionStart : 0;
  box.innerHTML = bibKpis() + (BIB.aba === 'oleos' ? bibOleos() : BIB.aba === 'filtros' ? bibFiltros() : bibEquip());
  if (foco) { const e = bibEl(foco); if (e) { e.focus(); try { e.setSelectionRange(pos, pos); } catch (x) {} } }
}
function bibKpis() {
  const E = BIB.d.equipamentos, f = E.reduce((n, e) => n + e.filtros.length, 0), cods = new Set(), pend = E.reduce((n, e) => n + e.filtros.filter(x => x.status !== 'importado').length, 0);
  E.forEach(e => e.filtros.forEach(x => cods.add(x.codigo_norm)));
  const k = (t, v, c) => `<div class="imp-kpi${c || ''}"><span>${t}</span><strong>${v}</strong></div>`;
  return `<div class="imp-kpis bib-kpis">${k('Equipamentos', E.length)}${k('Com óleo cadastrado', E.filter(e => e.sistemas.length).length)}${k('Aplicações de filtro', f)}${k('Códigos de filtro', cods.size)}${k('Filtros a conferir', pend, pend ? ' warn' : ' ok')}</div>`;
}
const bibOptEq = sel => BIB.d.equipamentos.map(e => `<option value="${bibH(e.chave)}"${e.chave === sel ? ' selected' : ''}>${bibH(e.codigo)}</option>`).join('');

/* ---- por equipamento: tudo de um equipamento numa tela ---- */
function bibEquip() {
  const e = BIB.d.equipamentos.find(x => x.chave === BIB.eq) || BIB.d.equipamentos[0]; if (!e) return '<p class="muted">Sem dados.</p>';
  const grupos = {}; e.filtros.forEach(f => (grupos[f.subconjunto_rotulo] = grupos[f.subconjunto_rotulo] || []).push(f));
  return `<div class="bib-barra"><label>Equipamento <select id="bibEq" onchange="bibSet('eq',this.value)">${bibOptEq(e.chave)}</select></label><button class="button ghost" onclick="bibImprimir()">🖨 Imprimir ficha</button></div>
  <h3 class="bib-h">Óleos e fluidos</h3>
  ${e.sistemas.length ? `<div class="table-panel"><div class="table-scroll"><table class="orders-table"><thead><tr><th>Sistema</th><th>Especificação</th></tr></thead><tbody>${e.sistemas.map(s => `<tr><td>${bibH(s.categoria)}</td><td><b>${bibH(s.especificacao)}</b></td></tr>`).join('')}</tbody></table></div></div>` : '<p class="muted">Este equipamento não está na planilha de óleos.</p>'}
  <h3 class="bib-h">Filtros</h3>
  ${e.filtros.length ? Object.keys(grupos).map(g => `<div class="bib-sub">${bibH(g)}</div><div class="table-panel"><div class="table-scroll"><table class="orders-table"><thead><tr><th>Posição</th><th>Código</th><th>Fabricante</th><th>Situação</th></tr></thead><tbody>${grupos[g].map(bibLinhaF).join('')}</tbody></table></div></div>`).join('') : '<p class="muted">Este equipamento não tem filtros cadastrados na planilha.</p>'}`;
}
function bibLinhaF(f) {
  const av = f.alerta ? ({ fabricante_divergente: 'fabricante diverge', fabricante_ausente: 'sem fabricante', codigo_invalido: 'código inválido' }[f.alerta] || f.alerta) : '';
  return `<tr><td>${bibH(f.posicao)}</td><td><b><a href="#" title="Onde mais este filtro é usado" onclick="bibOndeUsa('${bibH(f.codigo_norm)}');return false">${bibH(f.codigo)}</a></b></td><td>${bibH(f.fabricante) || '—'}</td><td>${f.status === 'importado' ? '<span class="bib-ok">conferido</span>' : '<span class="bib-pend">a conferir</span>'}${av ? ` <small class="muted">· ${bibH(av)}</small>` : ''}</td></tr>`;
}

/* ---- óleos: matriz equipamento × sistema, com busca pela especificação ---- */
function bibOleos() {
  const d = BIB.d, q = bibNorm(BIB.q), cats = d.categorias;
  const eqs = d.equipamentos.filter(e => e.sistemas.length);
  const lista = eqs.filter(e => !q || bibNorm(e.codigo).includes(q) || e.sistemas.some(s => bibNorm(s.especificacao).includes(q)));
  const cel = (e, c) => { const s = e.sistemas.find(x => x.categoria_id === c.id); const t = s ? bibH(s.especificacao) : '<span class="muted">—</span>'; return `<td${s && q && bibNorm(s.especificacao).includes(q) ? ' class="bib-hit"' : ''}>${t}</td>`; };
  return `<div class="bib-barra"><label>Buscar óleo ou equipamento <input id="bibQ" type="search" placeholder="ex.: 15W40, ISO VG 220, DOT4, CR180" value="${bibH(BIB.q)}" oninput="bibSet('q',this.value)"></label><span class="muted">${lista.length} de ${eqs.length} equipamentos</span></div>
  <div class="table-panel"><div class="table-scroll"><table class="orders-table bib-matriz"><thead><tr><th>Equipamento</th>${cats.map(c => `<th>${bibH(c.nome)}</th>`).join('')}</tr></thead><tbody>${lista.map(e => `<tr><td><b><a href="#" onclick="BIB.eq='${bibH(e.chave)}';bibAba('equip');return false">${bibH(e.codigo)}</a></b></td>${cats.map(c => cel(e, c)).join('')}</tr>`).join('') || '<tr><td colspan="99" class="muted">Nada encontrado.</td></tr>'}</tbody></table></div></div>`;
}

/* ---- filtros: busca por código/equipamento + filtros de subconjunto, fabricante e situação ---- */
function bibFiltrados() {
  const q = bibNorm(BIB.q); const out = [];
  BIB.d.equipamentos.forEach(e => e.filtros.forEach(f => {
    if (BIB.sub && f.subconjunto !== BIB.sub) return; if (BIB.fab && f.fabricante !== BIB.fab) return; if (BIB.st && f.status !== BIB.st) return;
    if (q && !(bibNorm(f.codigo).includes(q) || bibNorm(f.codigo_norm).includes(q) || bibNorm(e.codigo).includes(q) || bibNorm(f.fabricante).includes(q) || bibNorm(f.posicao).includes(q))) return;
    out.push([e, f]);
  }));
  return out;
}
function bibFiltros() {
  const d = BIB.d, L = bibFiltrados();
  const opt = (arr, sel, rot) => arr.map(x => `<option value="${bibH(x.v)}"${x.v === sel ? ' selected' : ''}>${bibH(x.t)}</option>`).join('');
  return `<div class="bib-barra"><label>Buscar código, equipamento ou fabricante <input id="bibQ" type="search" placeholder="ex.: P552564, WEGA, EE-150" value="${bibH(BIB.q)}" oninput="bibSet('q',this.value)"></label>
    <label>Conjunto <select onchange="bibSet('sub',this.value)"><option value="">Todos</option>${opt(d.subconjuntos.map(s => ({ v: s.id, t: s.nome })), BIB.sub)}</select></label>
    <label>Fabricante <select onchange="bibSet('fab',this.value)"><option value="">Todos</option>${opt(d.fabricantes.map(s => ({ v: s, t: s })), BIB.fab)}</select></label>
    <label>Situação <select onchange="bibSet('st',this.value)"><option value="">Todas</option>${opt([{ v: 'importado', t: 'Conferido' }, { v: 'pendente', t: 'A conferir' }], BIB.st)}</select></label>
    <button class="button ghost" onclick="bibCsv()">⇩ CSV</button><span class="muted">${L.length} filtro(s)</span></div>
  <div class="table-panel"><div class="table-scroll"><table class="orders-table"><thead><tr><th>Equipamento</th><th>Conjunto</th><th>Posição</th><th>Código</th><th>Fabricante</th><th>Situação</th></tr></thead><tbody>${L.map(([e, f]) => `<tr><td><b><a href="#" onclick="BIB.eq='${bibH(e.chave)}';bibAba('equip');return false">${bibH(e.codigo)}</a></b></td><td>${bibH(f.subconjunto_rotulo)}</td><td>${bibH(f.posicao)}</td><td><b><a href="#" title="Onde mais este filtro é usado" onclick="bibOndeUsa('${bibH(f.codigo_norm)}');return false">${bibH(f.codigo)}</a></b></td><td>${bibH(f.fabricante) || '—'}</td><td>${f.status === 'importado' ? '<span class="bib-ok">conferido</span>' : '<span class="bib-pend">a conferir</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nada encontrado.</td></tr>'}</tbody></table></div></div>`;
}
function bibCsv() {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const linhas = [['Equipamento', 'Conjunto', 'Posição', 'Código', 'Fabricante', 'Situação'].map(q).join(';')].concat(bibFiltrados().map(([e, f]) => [e.codigo, f.subconjunto_rotulo, f.posicao, f.codigo, f.fabricante, f.status === 'importado' ? 'conferido' : 'a conferir'].map(q).join(';')));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = 'biblioteca_filtros.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* clicar num código de filtro → lista todos os equipamentos que usam o mesmo código */
function bibOndeUsa(cod) { BIB.q = cod; BIB.sub = ''; BIB.fab = ''; BIB.st = ''; BIB.aba = 'filtros'; bibRender(); }

/* ficha do equipamento para imprimir (óleos + filtros) */
function bibImprimir() {
  const e = BIB.d.equipamentos.find(x => x.chave === BIB.eq); if (!e) return;
  const hoje = new Date().toLocaleDateString('pt-BR');
  const oleos = e.sistemas.map(s => `<tr><td>${bibH(s.categoria)}</td><td><b>${bibH(s.especificacao)}</b></td></tr>`).join('') || '<tr><td colspan="2">Sem óleo cadastrado.</td></tr>';
  const fil = e.filtros.map(f => `<tr><td>${bibH(f.subconjunto_rotulo)}</td><td>${bibH(f.posicao)}</td><td><b>${bibH(f.codigo)}</b></td><td>${bibH(f.fabricante) || '—'}</td><td>${f.status === 'importado' ? 'conferido' : 'A CONFERIR'}</td></tr>`).join('') || '<tr><td colspan="5">Sem filtros cadastrados.</td></tr>';
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha ${bibH(e.codigo)}</title><style>
    @page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#111;margin:0}h1{font-size:18px;margin:0 0 2px}h2{font-size:13px;margin:16px 0 4px}p{margin:0 0 8px;color:#444}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #888;padding:5px 6px;text-align:left;vertical-align:top}th{background:#e8edf3;font-size:11px}tr{page-break-inside:avoid}</style></head><body>
    <h1>Ficha técnica — ${bibH(e.codigo)}</h1><p>Drilling do Brasil · Biblioteca técnica de manutenção · ${hoje}</p>
    <h2>Óleos e fluidos</h2><table><thead><tr><th>Sistema</th><th>Especificação</th></tr></thead><tbody>${oleos}</tbody></table>
    <h2>Filtros</h2><table><thead><tr><th>Conjunto</th><th>Posição</th><th>Código</th><th>Fabricante</th><th>Situação</th></tr></thead><tbody>${fil}</tbody></table>
    <script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`;
  const w = window.open('', '_blank'); if (!w) return alert('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.');
  w.document.open(); w.document.write(html); w.document.close();
}
