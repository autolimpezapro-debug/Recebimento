/* Recebimento Drilling — Pagamento do PC e compras no cartão (v3.78.1). */
'use strict';
const PG_FORMAS = { '': 'Não informado', cartao: 'Cartão de crédito', avista: 'À vista / Pix', prazo: 'A prazo (boleto/faturado)', outro: 'Outro' };
const pgRs = v => (v === null || v === undefined || v === '') ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/* Quadro "Pagamento" do drawer do pedido */
function pagamentoEditor(i) {
  const f = i.pagamento_forma || '', por = i.pagamento_origem === 'nf' ? 'Conferido pela NF.' : i.pagamento_origem === 'manual' ? 'Definido manualmente.' : i.pagamento_origem === 'pdf' ? 'Lido do PDF do pedido — corrija se precisar.' : 'Não consta no pedido. Informe abaixo, se souber.';
  const val = i.valor_pc !== null && i.valor_pc !== undefined && i.valor_pc !== '' ? Number(i.valor_pc).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  const pv = String(i.pagamento_previsto || '').split('|'), pvNome = pv[0] === 'nenhum' ? 'não informado' : (PG_FORMAS[pv[0]] || pv[0]);
  const aviso = i.pagamento_nf ? `<div class="muted" style="margin:0 0 8px;padding:8px 10px;border:1px solid ${i.pagamento_diverge ? '#b8862e' : '#345069'};border-radius:8px"><strong>${i.pagamento_diverge ? '⚠ Divergência: ' : '✓ '}</strong>${html(i.pagamento_nf)}${i.pagamento_previsto && i.pagamento_origem === 'nf' ? `<br>O PC dizia: ${html(pvNome)}${pv[2] ? ' (' + html(pv[2]) + ')' : ''}. O pedido foi corrigido conforme a NF — se estiver errado, ajuste abaixo e salve.` : ''}</div>` : '';
  return `${aviso}<div class="pagto-ed" id="pagtoEd${i.pc}"><div style="display:grid;grid-template-columns:1.3fr .7fr 1fr;gap:8px;align-items:end">
    <label class="form-line"><span>Forma</span><select data-p="forma" onchange="pagamentoMostrar(${i.pc})">${Object.entries(PG_FORMAS).map(([k, n]) => `<option value="${k}"${f === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label class="form-line" data-p="parBox"${f === 'cartao' ? '' : ' hidden'}><span>Parcelas</span><input data-p="parcelas" type="number" min="1" max="48" value="${Number(i.pagamento_parcelas) || 1}"></label>
    <label class="form-line"><span>Valor do pedido (R$)</span><input data-p="valor" inputmode="decimal" value="${html(val)}" placeholder="0,00"></label></div>
    <div data-p="cartaoBox" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px"${f === 'cartao' ? '' : ' hidden'}>
      <label class="form-line"><span>Qual cartão (opcional)</span><input data-p="cartao" maxlength="40" value="${html(i.cartao || '')}" placeholder="ex.: final 1234 / Alisson"></label>
      <label class="form-line"><span>Data em que foi passado (se diferente da do PC)</span><input data-p="data" type="date" value="${html(i.cartao_data || '')}"></label></div>
    <div style="display:flex;gap:10px;align-items:center;margin-top:8px"><button class="button primary small" type="button" onclick="pagamentoSalvar(${i.pc})">Salvar</button>
    <small class="muted">${html(i.pagamento_cond ? 'No PDF: ' + i.pagamento_cond + ' · ' : '')}${i.data_pc ? 'PC emitido em ' + html(i.data_pc.split('-').reverse().join('/')) + ' · ' : ''}${por}</small></div></div>`;
}
function pagamentoMostrar(pc) {
  const b = document.getElementById('pagtoEd' + pc); if (!b) return; const c = b.querySelector('[data-p=forma]').value === 'cartao';
  b.querySelector('[data-p=parBox]').hidden = !c; b.querySelector('[data-p=cartaoBox]').hidden = !c;
}
async function pagamentoSalvar(pc) {
  const b = document.getElementById('pagtoEd' + pc); if (!b) return; const g = k => b.querySelector(`[data-p=${k}]`).value;
  try {
    const r = await api('pc_pagamento', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc, forma: g('forma'), parcelas: g('parcelas'), valor: g('valor'), cartao: g('cartao'), cartao_data: g('data') }) });
    const k = items.findIndex(x => x.pc === pc); if (k >= 0) items[k] = normalized(r.item);
    renderOrders(); toast('Pagamento do pedido salvo.'); openDrawer(pc);
  } catch (e) { toast(e.message, true); }
}

/* Central de exportação: compras no cartão do período (CSV que abre no Excel) */
/* v3.78.1 — mesmas colunas da planilha do Compras (GED): DATA COMPRA · FORNECEDOR · VALOR · CARTÃO · QTD PARCELA · PC · NF */
async function cartaoBuscar() {
  const de = document.getElementById('cartaoDe')?.value || '', ate = document.getElementById('cartaoAte')?.value || '';
  const resp = await fetch(`api.php?action=compras_cartao&de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`, { credentials: 'same-origin', cache: 'no-store' }); const r = await resp.json();
  if (!r.ok) throw new Error(r.error || 'Falha ao buscar'); const L = r.compras || [];
  if (!L.length) throw new Error('Nenhuma compra no cartão nesse período. Confira se o pagamento dos pedidos foi lido (botão ao lado) ou marque o pedido como cartão.');
  window._cartaoCorrigidos = r.corrigidos || []; return L;
}
function cartaoMes() {
  const m = document.getElementById('cartaoMes')?.value; if (!m) return; const [a, mm] = m.split('-').map(Number);
  document.getElementById('cartaoDe').value = `${a}-${String(mm).padStart(2, '0')}-01`; document.getElementById('cartaoAte').value = `${a}-${String(mm).padStart(2, '0')}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}`;
}
function cartaoAvisos(L) {
  const c = window._cartaoCorrigidos || [], aconf = L.filter(x => !x.confirmado), dv = L.filter(x => x.aviso_nf), el = document.getElementById('cartaoAviso'); if (!el) return;
  const li = [];
  if (c.length) li.push(`<li><strong>${c.length} pedido(s) saíram do relatório</strong> porque a NF mostra que foi faturado (não cartão): ${c.map(x => 'PC ' + x.pc + ' ' + html(x.fornecedor)).join('; ')}.</li>`);
  if (dv.length) li.push(`<li><strong>${dv.length} com indício fraco na NF — conferir:</strong> ${dv.map(x => 'PC ' + x.pc + ' (' + html(x.aviso_nf) + ')').join('; ')}.</li>`);
  if (aconf.length) li.push(`<li><strong>${aconf.length} a confirmar</strong> (ainda sem NF vinculada; vale o que o PC diz): ${aconf.map(x => 'PC ' + x.pc).join(', ')}.</li>`);
  el.innerHTML = li.length ? '<ul style="margin:10px 0 0 18px">' + li.join('') + '</ul>' : '';
}
const cartaoLinhas = L => L.map(c => [c.data ? c.data.split('-').reverse().join('/') : '', c.fornecedor, c.valor != null ? Number(c.valor).toFixed(2).replace('.', ',') : '', c.cartao || '', c.parcelas || 1, c.pc, c.nf || '']);
async function cartaoExportar() {
  try {
    const L = await cartaoBuscar(); cartaoAvisos(L); const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"', cab = ['DATA COMPRA', 'FORNECEDOR', 'VALOR', 'CARTÃO', 'QTD PARCELA', 'PC', 'NF'];
    const lin = cartaoLinhas(L).map(l => l.map(q).join(';')), tot = L.reduce((s, c) => s + (Number(c.valor) || 0), 0);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + [cab.map(q).join(';')].concat(lin).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'compras_cartao_credito.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast(L.length + ' compra(s) no cartão · ' + pgRs(tot));
  } catch (e) { toast(e.message, true); }
}
/* Copia sem cabeçalho, pronto para colar na planilha do GED (colunas na mesma ordem). */
async function cartaoCopiar() {
  try {
    const L = await cartaoBuscar(); cartaoAvisos(L); const t = cartaoLinhas(L).map(l => l.map(v => { v = String(v); return /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join('\t')).join('\n');
    await navigator.clipboard.writeText(t); toast(L.length + ' linha(s) copiadas. Cole na primeira linha vazia da planilha (Ctrl+V).');
  } catch (e) { toast(e.name === 'NotAllowedError' ? 'O navegador bloqueou a cópia. Use “Baixar”.' : e.message, true); }
}
async function pagamentosLerPdfs() {
  if (!confirm('Ler a forma de pagamento e o valor dos PDFs dos pedidos que ainda não têm essa informação?\n\nO que foi marcado à mão não é alterado.')) return;
  try { const r = await api('pagamentos_ler_pdfs', { method: 'POST' }); toast(`${r.lidos} pedido(s) lido(s) do PDF. ${r.sem_pdf} sem PDF. Conferência com as NFs: ${r.corrigidos || 0} corrigido(s), ${r.confirmados || 0} confirmado(s), ${r.avisos || 0} para conferir.`); if (typeof load === 'function') load(); } catch (e) { toast(e.message, true); }
}
