/* Recebimento Drilling — Protocolo de NFs ao Financeiro (v3.36.0) */
'use strict';
const PRT = { p: null, aba: 'novo', q: '', forn: '', de: '', ate: '', sel: new Set(), st: '' };
const prtEl = id => document.getElementById(id);
const prtH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const prtD = s => s ? new Date(String(s).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '—';
const prtR = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const prtHoje = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const prtPode = op => typeof rdaPermite !== 'function' || rdaPermite('pedidos', op);
const PRT_ST = { GERADO: ['Aguardando entrega', 'warn'], ENTREGUE: ['Entregue — falta a via assinada', 'warn'], ASSINADO: ['Assinado e arquivado', 'ok'], CANCELADO: ['Cancelado', 'off'] };
/** Valor "1.234,56" / "1234.56" → número (espelha o PHP). */
function prtNum(v) {
  let s = String(v ?? '').replace(/[^0-9,.\-]/g, ''); if (!s || s === '-') return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{3}$/.test(s) && s.length > 4) s = s.replace(/\./g, '');
  return Number(s) || 0;
}
const prtKey = c => c.servico_id ? 'S|' + c.servico_id : c.pc + '|' + c.numeroNF + '|' + (c.serieNF || '');

async function prtApi(action, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (window.rdAuthCsrf) headers['X-RD-CSRF'] = window.rdAuthCsrf;
  const q = opts.query ? '&' + new URLSearchParams(opts.query) : '';
  const r = await fetch(`api.php?action=${action}${q}`, { cache: 'no-store', credentials: 'same-origin', ...opts, headers });
  let d; try { d = await r.json(); } catch { throw new Error('Resposta inválida do servidor'); }
  if (!r.ok || !d.ok) throw new Error(d.error || `Erro ${r.status}`);
  return d;
}
const prtPost = (a, b) => prtApi(a, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const prtToast = (m, e) => (typeof toast === 'function' ? toast(m, e) : alert(m));

async function protocolosInit() {
  try {
    PRT.p = await prtApi('protocolos_painel');
    try { PRT.cfg = (await prtApi('protocolos_email_config')).config; } catch { PRT.cfg = null; }
    const ativos = new Set(PRT.p.candidatos.map(prtKey));
    PRT.sel = new Set([...PRT.sel].filter(k => ativos.has(k)));
    prtRender();
  } catch (e) { prtEl('prtConteudo').innerHTML = `<div class="empty">${prtH(e.message)}</div>`; }
}
function prtAba(a) { PRT.aba = a; document.querySelectorAll('[data-prt-aba]').forEach(b => b.classList.toggle('active', b.dataset.prtAba === a)); prtRender(); }

function prtRender() {
  const k = PRT.p.kpis;
  prtEl('prtKpis').innerHTML = `
    <div class="imp-kpi ${k.candidatos ? 'warn' : 'ok'}"><span>NFs sem protocolo</span><strong>${k.candidatos}</strong><small>ainda não entregues ao Financeiro${k.servicos_pendentes ? ` · ${k.servicos_pendentes} de serviço` : ''}</small></div>
    <div class="imp-kpi ${k.aguardando_entrega ? 'warn' : ''}"><span>Aguardando entrega</span><strong>${k.aguardando_entrega}</strong><small>protocolo gerado, não entregue</small></div>
    <div class="imp-kpi ${k.aguardando_assinatura ? 'bad' : 'ok'}"><span>Aguardando assinatura</span><strong>${k.aguardando_assinatura}</strong><small>entregue, falta a via assinada</small></div>
    <div class="imp-kpi ok"><span>Assinados</span><strong>${k.assinados}</strong><small>arquivados</small></div>
    <div class="imp-kpi ${k.sem_nf ? 'warn' : ''}"><span>Recebidos sem NF</span><strong>${k.sem_nf}</strong><small>pedido recebido sem número de NF</small></div>`;
  if (PRT.aba === 'novo') return prtRenderNovo();
  if (PRT.aba === 'protocolos') return prtRenderLista();
  if (PRT.aba === 'tempo') return prtRenderTempo();
  if (PRT.aba === 'servicos') return prtRenderServicos();
  return prtRenderSemNf();
}

/* ---------- novo protocolo: escolher as NFs ---------- */
function prtFiltrados() {
  const q = PRT.q.trim().toLowerCase();
  return PRT.p.candidatos.filter(c => (!PRT.forn || c.fornecedor === PRT.forn) && (!PRT.de || c.data >= PRT.de) && (!PRT.ate || c.data <= PRT.ate)
    && (!q || [c.pc, c.numeroNF, c.fornecedor, c.solicitante, c.descricao || '', c.servico_id ? 'serviço servico' : ''].join(' ').toLowerCase().includes(q)));
}
function prtRenderNovo() {
  const p = PRT.p;
  prtEl('prtConteudo').innerHTML = `
    <div class="loc-filtros prt-filtros"><input type="search" id="prtQ" placeholder="Buscar PC, número da NF, fornecedor…" value="${prtH(PRT.q)}" oninput="PRT.q=this.value;prtTabela()">
      <select onchange="PRT.forn=this.value;prtTabela()"><option value="">Todos os fornecedores</option>${p.fornecedores.sort().map(f => `<option ${f === PRT.forn ? 'selected' : ''} value="${prtH(f)}">${prtH(f)}</option>`).join('')}</select>
      <label class="prt-data">Recebido de <input type="date" value="${PRT.de}" onchange="PRT.de=this.value;prtTabela()"></label>
      <label class="prt-data">até <input type="date" value="${PRT.ate}" onchange="PRT.ate=this.value;prtTabela()"></label>
      ${prtPode('editar') ? '<button type="button" class="button ghost" onclick="prtServico()" title="Nota de serviço que não passa pelo Recebimento">＋ NF de serviço</button>' : ''}</div>
    <div id="prtTabela"></div>
    <div class="prt-barra" id="prtBarra"></div>`;
  prtTabela();
}
function prtTabela() {
  const L = prtFiltrados();
  const todos = L.length && L.every(c => PRT.sel.has(prtKey(c)));
  prtEl('prtTabela').innerHTML = !PRT.p.candidatos.length
    ? '<div class="empty">Nenhuma NF pendente de protocolo. Todas as notas dos pedidos recebidos já estão em algum protocolo.</div>'
    : `<div class="prt-scroll"><table class="orders-table prt-tab"><thead><tr><th class="prt-ck"><input type="checkbox" ${todos ? 'checked' : ''} onchange="prtMarcarTodos(this.checked)" aria-label="Selecionar todos"></th><th>NF / série</th><th>Pedido (PC)</th><th>Fornecedor</th><th>Emissão</th><th>Recebido em</th><th>Valor</th></tr></thead>
      <tbody>${L.map(c => { const k = prtKey(c); return `<tr class="${PRT.sel.has(k) ? 'prt-on' : ''}" onclick="prtToggle('${prtH(k).replace(/'/g, '&#39;')}')"><td class="prt-ck"><input type="checkbox" ${PRT.sel.has(k) ? 'checked' : ''} tabindex="-1"></td>
        <td data-l="NF"><b>${prtH(c.numeroNF)}</b>${c.serieNF ? ` <small class="muted">s.${prtH(c.serieNF)}</small>` : ''}</td><td data-l="Pedido">${c.servico_id ? `<span class="est-badge warn">Serviço</span>${c.pc ? ' PC ' + prtH(c.pc) : ''}` : prtH(c.pc_exib || c.pc)}${c.consolidada ? ' <small class="muted" title="Uma NF cobrindo vários pedidos">NF única</small>' : ''}</td><td data-l="Fornecedor">${prtH(c.fornecedor)}${c.descricao ? `<br><small class="muted">${prtH(c.descricao)}</small>` : ''}</td>
        <td data-l="Emissão">${prtD(c.emissaoNF)}</td><td data-l="Recebido em">${prtD(c.data)}</td><td data-l="Valor">${prtNum(c.valorNF) ? prtR(prtNum(c.valorNF)) : '—'}</td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">Nada com esse filtro.</td></tr>'}</tbody></table></div>`;
  prtBarra();
}
function prtToggle(k) { PRT.sel.has(k) ? PRT.sel.delete(k) : PRT.sel.add(k); prtTabela(); }
function prtMarcarTodos(on) { prtFiltrados().forEach(c => on ? PRT.sel.add(prtKey(c)) : PRT.sel.delete(prtKey(c))); prtTabela(); }
function prtBarra() {
  const sel = PRT.p.candidatos.filter(c => PRT.sel.has(prtKey(c)));
  const tot = sel.reduce((s, c) => s + prtNum(c.valorNF), 0);
  prtEl('prtBarra').innerHTML = `<div><b>${sel.length}</b> NF(s) selecionada(s)${tot ? ` · <b>${prtR(tot)}</b>` : ''}</div>
    <div class="prt-barra-b"><button class="button ghost" ${sel.length ? '' : 'disabled'} onclick="PRT.sel.clear();prtTabela()">Limpar</button>
    ${prtPode('editar') ? `<button class="button primary" ${sel.length ? '' : 'disabled'} onclick="prtGerar()">📄 Gerar protocolo</button>` : ''}</div>`;
}

function prtModal(titulo, html, largura) {
  const bg = document.createElement('div'); bg.className = 'rd-ass-bg';
  bg.innerHTML = `<div class="rd-ass" style="width:min(${largura || 560}px,100%)"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h2>${titulo}</h2><button type="button" class="icon-btn" data-x>×</button></div>${html}</div>`;
  document.body.appendChild(bg);
  bg.querySelectorAll('[data-x],[data-x2]').forEach(b => b.onclick = () => bg.remove());
  return bg;
}
const prtVal = (bg, n) => { const el = bg.querySelector(`[name="${n}"]`); return el ? el.value : ''; };

function prtGerar() {
  const sel = PRT.p.candidatos.filter(c => PRT.sel.has(prtKey(c)));
  if (!sel.length) return;
  const bg = prtModal('Gerar protocolo de NFs', `<p><b>${sel.length}</b> nota(s) fiscal(is) de <b>${new Set(sel.map(c => c.fornecedor)).size}</b> fornecedor(es).</p>
    <div class="rd-ass-campos"><label>Entregar para<input name="destinatario" value="Financeiro" maxlength="80"></label>
    <label>Observações (opcional)<input name="obs" maxlength="600" placeholder="Ex.: NFs de material de manutenção da semana"></label></div>
    ${prtEmailNota()}
    <p class="muted" style="font-size:12px">Depois de gerar, as NFs saem da lista de pendentes e o protocolo abre para impressão em 2 vias (Financeiro e Recebimento).</p>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button type="button" class="button primary" data-ok>Gerar e imprimir</button></div>`);
  bg.querySelector('[data-ok]').onclick = async function () {
    this.disabled = true;
    try {
      const r = await prtPost('protocolos_criar', { destinatario: prtVal(bg, 'destinatario'), obs: prtVal(bg, 'obs'), linhas: sel.map(c => c.servico_id ? { servico_id: c.servico_id } : ({ pc: c.pc, numeroNF: c.numeroNF, serieNF: c.serieNF || '' })) });
      bg.remove(); PRT.sel.clear(); prtToast(`Protocolo ${r.protocolo.id} gerado`);
      PRT.aba = 'protocolos'; document.querySelectorAll('[data-prt-aba]').forEach(b => b.classList.toggle('active', b.dataset.prtAba === 'protocolos'));
      await protocolosInit(); prtPronto(r.protocolo, r.email);
    } catch (e) { prtToast(e.message, true); this.disabled = false; }
  };
}
function prtPronto(p, em) {
  const id = encodeURIComponent(p.id);
  const bg = prtModal(`Protocolo ${prtH(p.id)} gerado`, `<p><b>${p.qtd_nfs}</b> nota(s)${p.total_valor ? ' · ' + prtR(p.total_valor) : ''}. Imprima em 2 vias para o ${prtH(p.destinatario)} assinar, ou baixe o arquivo.</p>
    ${prtEmailRes(em)}
    <div class="prt-pronto"><button type="button" class="button primary" data-imp>🖨 Imprimir (2 vias)</button>
    <a class="button ghost" href="api.php?action=protocolos_pdf&id=${id}" download>⬇ Baixar PDF</a>
    <a class="button ghost" href="api.php?action=protocolos_csv&id=${id}" download>⬇ Excel (CSV)</a></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Fechar</button></div>`, 480);
  bg.querySelector('[data-imp]').onclick = () => prtImprimir(p.id);
}
function prtImprimir(id) { window.open(`api.php?action=protocolos_imprimir&id=${encodeURIComponent(id)}`, '_blank'); }

/* ---------- protocolos gerados ---------- */
function prtRenderLista() {
  const L = PRT.p.protocolos.filter(p => !PRT.st || p.status === PRT.st);
  const cont = {}; PRT.p.protocolos.forEach(p => cont[p.status] = (cont[p.status] || 0) + 1);
  prtEl('prtConteudo').innerHTML = `<div class="imp-filtros prt-st">${[['', 'Todos'], ['GERADO', 'Aguardando entrega'], ['ENTREGUE', 'Aguardando assinatura'], ['ASSINADO', 'Assinados'], ['CANCELADO', 'Cancelados']].map(([v, t]) =>
      `<button class="est-tab ${PRT.st === v ? 'active' : ''}" onclick="PRT.st='${v}';prtRenderLista()">${t}${v ? ` (${cont[v] || 0})` : ` (${PRT.p.protocolos.length})`}</button>`).join('')}</div>
    ${L.map(prtCard).join('') || '<div class="empty">Nenhum protocolo nesta visão.</div>'}`;
}
function prtCard(p) {
  const [rot, cls] = PRT_ST[p.status] || [p.status, ''];
  const atraso = p.dias_aberto != null && p.dias_aberto >= 3 ? `<span class="prt-atraso">há ${p.dias_aberto} dias sem fechar</span>` : '';
  return `<article class="panel prt-card ${p.status === 'CANCELADO' ? 'prt-cancelado' : ''}"><div class="prt-top"><div><h3>${prtH(p.id)} <span class="prt-badge ${cls}">${prtH(rot)}</span> ${atraso} ${p.link_ativo_ate ? '<span class="prt-badge warn" title="Link de assinatura ativo">✉ link ativo até ' + prtD(p.link_ativo_ate) + '</span>' : ''}</h3>
    <p class="muted">${prtD(p.criado_em)} · ${prtH(p.criado_por)} → <b>${prtH(p.destinatario)}</b> · ${p.qtd_nfs} NF(s)${p.total_valor ? ' · ' + prtR(p.total_valor) : ''}${p.recebido_por ? ' · recebido por <b>' + prtH(p.recebido_por) + '</b>' : ''}${p.entregue_em ? ' em ' + prtD(p.entregue_em) : ''}</p></div>
    <div class="prt-acoes">${p.status !== 'CANCELADO' ? `<button class="button ghost" onclick="prtImprimir('${p.id}')">🖨 Imprimir</button><a class="button ghost" href="api.php?action=protocolos_pdf&id=${encodeURIComponent(p.id)}" download>⬇ Baixar PDF</a><a class="button ghost" href="api.php?action=protocolos_csv&id=${encodeURIComponent(p.id)}" download>⬇ Excel (CSV)</a>` : ''}${prtAcoes(p)}</div></div>
    <details class="prt-det"><summary>Ver as ${p.qtd_nfs} nota(s)</summary><div class="prt-scroll"><table class="orders-table"><thead><tr><th>NF</th><th>PC</th><th>Fornecedor</th><th>Emissão</th><th>Valor</th></tr></thead><tbody>
      ${p.linhas.map(l => `<tr><td><b>${prtH(l.numeroNF)}</b>${l.serieNF ? ' <small class="muted">s.' + prtH(l.serieNF) + '</small>' : ''}</td><td>${prtH(l.pc_exib || l.pc)}</td><td>${prtH(l.fornecedor)}</td><td>${prtD(l.emissaoNF)}</td><td>${prtNum(l.valorNF) ? prtR(prtNum(l.valorNF)) : '—'}</td></tr>`).join('')}</tbody></table></div>
      ${p.obs ? `<p class="muted"><b>Obs.:</b> ${prtH(p.obs)}</p>` : ''}${p.motivo_cancelamento ? `<p class="muted"><b>Cancelado:</b> ${prtH(p.motivo_cancelamento)}</p>` : ''}
      ${p.assinatura_digital ? `<div class="prt-digi"><svg viewBox="0 0 600 200" class="prt-sigsvg"><path d="${prtTracoD(p.assinatura_digital.tracos)}" fill="none" stroke="#0b1f5c" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>✍ Assinado digitalmente</b> por ${prtH(p.assinatura_digital.nome)}${p.assinatura_digital.cargo ? ' (' + prtH(p.assinatura_digital.cargo) + ')' : ''}<br><span class="muted">${prtD(p.assinatura_digital.em)} ${prtH(String(p.assinatura_digital.em).slice(11, 16))} · código ${prtH(p.assinatura_digital.codigo)}</span></div></div>` : ''}
      <div class="prt-docs">${(p.documentos || []).map(a => `<a href="${prtH(a.url)}" target="_blank" rel="noopener">📎 ${prtH(a.nome)}</a> <a href="${prtH(a.url)}&baixar=1" class="muted">baixar</a>`).join(' · ') || '<span class="muted">Nenhuma via assinada anexada.</span>'}</div>
      <details class="prt-hist"><summary>Histórico</summary><ul>${(p.historico || []).map(h => `<li>${prtD(h.em)} ${prtH(String(h.em).slice(11, 16))} · ${prtH(h.por)} — ${prtH(h.acao)}</li>`).join('')}</ul></details></details></article>`;
}
function prtAcoes(p) {
  if (!prtPode('editar') && !prtPode('anexar')) return '';
  const b = [];
  if (p.status === 'GERADO' && prtPode('editar')) b.push(`<button class="button primary" onclick="prtEntregar('${p.id}')">Marcar entregue</button>`);
  if (['GERADO', 'ENTREGUE'].includes(p.status) && prtPode('editar')) b.push(`<button class="button primary" onclick="prtAssinarDigital('${p.id}')">✍ Assinar no sistema</button>`);
  if (['GERADO', 'ENTREGUE'].includes(p.status) && prtPode('editar')) b.push(`<button class="button ghost" onclick="prtEnviarEmail('${p.id}')">✉ ${p.email_enviado_em ? 'Reenviar e-mail' : 'Enviar por e-mail'}</button>`);
  if (['GERADO', 'ENTREGUE'].includes(p.status) && prtPode('anexar')) b.push(`<label class="button ghost prt-up">📎 Anexar via assinada<input type="file" accept="application/pdf,image/*" hidden onchange="prtUpload('${p.id}',this)"></label>`);
  if (['GERADO', 'ENTREGUE'].includes(p.status) && prtPode('editar') && (p.documentos || []).length) b.push(`<button class="button primary" onclick="prtAssinar('${p.id}')">Arquivar como assinado</button>`);
  if (p.status === 'ASSINADO' && prtPode('editar')) b.push(`<button class="button ghost" onclick="prtMotivo('${p.id}','reabrir','Reabrir protocolo')">Reabrir</button>`);
  if (['GERADO', 'ENTREGUE'].includes(p.status) && prtPode('editar')) b.push(`<button class="button ghost" onclick="prtMotivo('${p.id}','cancelar','Cancelar protocolo')">Cancelar</button>`);
  return b.join('');
}
async function prtStatus(bg, body, msg) {
  const btn = bg && bg.querySelector('[data-ok]'); if (btn) btn.disabled = true;
  try { await prtPost('protocolos_status', body); if (bg) bg.remove(); prtToast(msg); await protocolosInit(); }
  catch (e) { prtToast(e.message, true); if (btn) btn.disabled = false; }
}
function prtEntregar(id) {
  const bg = prtModal('Marcar como entregue', `<p>Quem do <b>Financeiro</b> recebeu o protocolo <b>${prtH(id)}</b>?</p><div class="rd-ass-campos"><label>Recebido por*<input name="recebido_por" maxlength="80" placeholder="Nome de quem recebeu"></label>
    <label>Data da entrega<input name="data" type="date" value="${prtHoje()}"></label></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Voltar</button><button type="button" class="button primary" data-ok>Confirmar entrega</button></div>`);
  bg.querySelector('[data-ok]').onclick = () => prtStatus(bg, { id, acao: 'entregar', recebido_por: prtVal(bg, 'recebido_por'), data: prtVal(bg, 'data') }, 'Entrega registrada');
}
function prtAssinar(id) {
  const bg = prtModal('Arquivar como assinado', `<p>A via assinada de <b>${prtH(id)}</b> está anexada. Confirme a data da assinatura.</p><div class="rd-ass-campos"><label>Data da assinatura<input name="data" type="date" value="${prtHoje()}"></label></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Voltar</button><button type="button" class="button primary" data-ok>Arquivar</button></div>`, 460);
  bg.querySelector('[data-ok]').onclick = () => prtStatus(bg, { id, acao: 'assinar', data: prtVal(bg, 'data') }, 'Protocolo arquivado como assinado');
}
function prtMotivo(id, acao, titulo) {
  const bg = prtModal(titulo, `<p><b>${prtH(id)}</b>${acao === 'cancelar' ? ' — as NFs voltam à lista de pendentes.' : ''}</p><div class="rd-ass-campos"><label>Motivo*<input name="motivo" maxlength="200"></label></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Voltar</button><button type="button" class="button primary" data-ok>Confirmar</button></div>`, 480);
  bg.querySelector('[data-ok]').onclick = () => prtStatus(bg, { id, acao, motivo: prtVal(bg, 'motivo') }, acao === 'cancelar' ? 'Protocolo cancelado' : 'Protocolo reaberto');
}
async function prtUpload(id, inp) {
  const f = inp.files && inp.files[0]; if (!f) return;
  if (f.size > 15 * 1024 * 1024) { prtToast('Arquivo maior que 15 MB.', true); inp.value = ''; return; }
  const fd = new FormData(); fd.append('id', id); fd.append('arquivo', f);
  try { await prtApi('protocolos_doc_enviar', { method: 'POST', body: fd }); prtToast('Via assinada anexada'); await protocolosInit(); }
  catch (e) { prtToast(e.message, true); } finally { inp.value = ''; }
}

/* ---------- recebidos sem NF ---------- */
function prtRenderSemNf() {
  const L = PRT.p.sem_nf;
  prtEl('prtConteudo').innerHTML = L.length ? `<div class="panel"><p class="muted">Pedidos já recebidos que <b>não têm número de NF</b> cadastrado. Abra o pedido em <b>Pedidos</b>, informe a NF e eles aparecem aqui na tela de novo protocolo.${PRT.p.kpis.sem_nf > L.length ? ` (mostrando ${L.length} de ${PRT.p.kpis.sem_nf})` : ''}</p>
    <div class="prt-scroll"><table class="orders-table"><thead><tr><th>Pedido (PC)</th><th>Fornecedor</th><th>Recebido em</th></tr></thead><tbody>${L.map(x => `<tr><td><b>${prtH(x.pc)}</b></td><td>${prtH(x.fornecedor)}</td><td>${prtD(x.data)}</td></tr>`).join('')}</tbody></table></div></div>`
    : '<div class="empty">Todos os pedidos recebidos têm número de NF.</div>';
}

/* ---- Assinatura digital (v3.37.0): desenhada na tela (dedo, caneta ou mouse), guardada como traços vetoriais ---- */
function prtTracoD(tr) { return (tr || []).map(t => 'M' + t[0][0] + ' ' + t[0][1] + t.slice(1).map(q => 'L' + q[0] + ' ' + q[1]).join('') + (t.length === 1 ? 'l0.1 0' : '')).join(''); }
function prtAssinarDigital(id) {
  const p = (PRT.p && PRT.p.protocolos || []).find(x => x.id === id) || {};
  const bg = prtModal('Assinar protocolo no sistema', `<p>Protocolo <b>${prtH(id)}</b> · ${p.qtd_nfs || ''} NF(s)${p.total_valor ? ' · ' + prtR(p.total_valor) : ''}. Quem recebe as notas assina abaixo com o dedo, a caneta ou o mouse.</p>
    <div class="rd-ass-campos"><label>Nome de quem recebeu*<input name="recebido_por" maxlength="80" placeholder="Nome completo" value="${prtH(p.recebido_por || '')}"></label><label>Cargo / setor<input name="cargo" maxlength="60" placeholder="Ex.: Financeiro"></label></div>
    <div class="prt-sigwrap"><canvas class="prt-sigpad" width="600" height="200"></canvas><span class="prt-sigdica">Assine aqui</span></div>
    <label class="prt-sigok"><input type="checkbox" name="ciente"> Confirmo o recebimento das notas fiscais listadas neste protocolo.</label>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Voltar</button><button type="button" class="button ghost" data-limpar>Limpar</button><button type="button" class="button primary" data-ok>Assinar e arquivar</button></div>`, 560);
  const cv = bg.querySelector('.prt-sigpad'), cx = cv.getContext('2d'); let tracos = [], atual = null;
  const pos = e => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * 600 / r.width), Math.round((e.clientY - r.top) * 200 / r.height)]; };
  const pinta = () => { cx.clearRect(0, 0, 600, 200); cx.strokeStyle = '#0b1f5c'; cx.lineWidth = 4; cx.lineCap = cx.lineJoin = 'round'; tracos.forEach(t => { cx.beginPath(); cx.moveTo(t[0][0], t[0][1]); t.slice(1).forEach(q => cx.lineTo(q[0], q[1])); if (t.length === 1) cx.lineTo(t[0][0] + .1, t[0][1]); cx.stroke(); }); bg.querySelector('.prt-sigdica').style.display = tracos.length ? 'none' : ''; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); atual = [pos(e)]; tracos.push(atual); pinta(); });
  cv.addEventListener('pointermove', e => { if (!atual) return; e.preventDefault(); const q = pos(e), u = atual[atual.length - 1]; if (Math.abs(q[0] - u[0]) + Math.abs(q[1] - u[1]) >= 2 && atual.length < 1500) { atual.push(q); pinta(); } });
  ['pointerup', 'pointercancel'].forEach(ev => cv.addEventListener(ev, () => { atual = null; }));
  bg.querySelector('[data-limpar]').onclick = () => { tracos = []; atual = null; pinta(); };
  bg.querySelector('[data-ok]').onclick = () => {
    if (!bg.querySelector('[name=ciente]').checked) return prtToast('Marque a confirmação de recebimento.', true);
    prtStatus(bg, { id, acao: 'assinar_digital', recebido_por: prtVal(bg, 'recebido_por'), cargo: prtVal(bg, 'cargo'), tracos }, 'Protocolo assinado e arquivado');
  };
}

/* v3.59.0 — e-mail automático + assinatura eletrônica por link */
function prtEmailNota() {
  const c = PRT.cfg;
  if (c && c.ativo && (c.emails || []).length) return `<p class="muted" style="font-size:12px">✉ Será enviado por e-mail para <b>${prtH(c.emails.join(', '))}</b>, com o PDF e o botão de assinatura eletrônica.</p>`;
  return `<p class="muted" style="font-size:12px">✉ Envio por e-mail desligado. ${prtPode('aprovar') ? 'Ative em "E-mail e assinatura".' : ''}</p>`;
}
function prtEmailRes(em) {
  if (!em) return '';
  if (em.enviado) return `<p class="prt-emailok">✉ E-mail enviado para <b>${prtH((em.para || []).join(', '))}</b> com o link de assinatura eletrônica.</p>`;
  if (em.motivo === 'sem_config') return '<p class="muted">✉ E-mail automático desligado (Protocolos › ⚙ E-mail e assinatura).</p>';
  return `<p class="prt-emailerro">⚠ O e-mail não foi enviado: ${prtH(em.motivo || 'erro')}. Use "✉ Enviar por e-mail" no protocolo para tentar de novo.</p>`;
}
function prtEnviarEmail(id) {
  const pad = ((PRT.cfg && PRT.cfg.emails) || []).join(', ');
  const bg = prtModal('Enviar protocolo por e-mail', `<p class="muted">Será criado um link novo de assinatura; o anterior deixa de valer.</p>
    <div class="rd-ass-campos"><label>E-mail(s) — separe por vírgula<input name="emails" value="${prtH(pad)}" maxlength="300" placeholder="financeiro@empresa.com"></label></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button type="button" class="button primary" data-ok>✉ Enviar</button></div>`, 480);
  bg.querySelector('[data-ok]').onclick = async function () {
    this.disabled = true;
    try {
      const r = await prtPost('protocolos_email_enviar', { id, emails: prtVal(bg, 'emails') });
      if (!r.email.enviado) throw new Error(r.email.motivo || 'Não foi possível enviar.');
      bg.remove(); prtToast('E-mail enviado para ' + r.email.para.join(', ')); await protocolosInit();
    } catch (e) { prtToast(e.message, true); this.disabled = false; }
  };
}
function prtConfigEmail() {
  const c = PRT.cfg || { ativo: true, emails: ['almoxarifado@drilling.com.br'], validade_dias: 7, anexar_pdf: true, confirmar: true };
  const bg = prtModal('E-mail e assinatura eletrônica', `<p class="muted">Ao gerar um protocolo, o sistema envia ao(s) e-mail(s) abaixo o resumo, o PDF e um botão para assinar eletronicamente (sem senha). Usa o mesmo e-mail (SMTP) dos Alertas de estoque.</p>
    <div class="rd-ass-campos"><label style="flex-direction:row;gap:8px;align-items:center"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}> Enviar automaticamente ao gerar o protocolo</label>
    <label>E-mail principal<input name="e0" type="email" value="${prtH((c.emails || [])[0] || 'almoxarifado@drilling.com.br')}" maxlength="120"></label>
    <label>E-mail opcional 2<input name="e1" type="email" value="${prtH((c.emails || [])[1] || '')}" maxlength="120" placeholder="(opcional)"></label>
    <label>E-mail opcional 3<input name="e2" type="email" value="${prtH((c.emails || [])[2] || '')}" maxlength="120" placeholder="(opcional)"></label>
    <label>E-mail opcional 4<input name="e3" type="email" value="${prtH((c.emails || [])[3] || '')}" maxlength="120" placeholder="(opcional)"></label>
    <label>Validade do link (dias)<input name="validade_dias" type="number" min="1" max="60" value="${c.validade_dias || 7}"></label>
    <label style="flex-direction:row;gap:8px;align-items:center"><input type="checkbox" name="anexar_pdf" ${c.anexar_pdf ? 'checked' : ''}> Anexar o PDF do protocolo</label>
    <label style="flex-direction:row;gap:8px;align-items:center"><input type="checkbox" name="confirmar" ${c.confirmar ? 'checked' : ''}> Avisar por e-mail (com o PDF assinado) quando for assinado</label></div>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button type="button" class="button primary" data-ok>Salvar</button></div>`, 520);
  const ck = n => bg.querySelector(`[name="${n}"]`).checked;
  bg.querySelector('[data-ok]').onclick = async function () {
    this.disabled = true;
    try {
      PRT.cfg = (await prtPost('protocolos_email_config_salvar', { ativo: ck('ativo'), emails: [0, 1, 2, 3].map(i => prtVal(bg, 'e' + i)).filter(Boolean), validade_dias: prtVal(bg, 'validade_dias'), anexar_pdf: ck('anexar_pdf'), confirmar: ck('confirmar') })).config;
      bg.remove(); prtToast('Configuração salva.');
    } catch (e) { prtToast(e.message, true); this.disabled = false; }
  };
}


/* ---------- v3.78.1: tempo de liberação das NFs (chegada → entrega ao Financeiro) ---------- */
PRT.tIni = PRT.tIni || ''; PRT.tFim = PRT.tFim || ''; PRT.tSo = PRT.tSo || '';
const prtDt = v => v ? v.split('-').reverse().join('/') : '—';
async function prtRenderTempo() {
  const el = prtEl('prtConteudo');
  el.innerHTML = '<div class="empty">Calculando…</div>';
  let t; try { t = await prtApi('protocolos_tempos', { query: { ini: PRT.tIni, fim: PRT.tFim } }); } catch (e) { el.innerHTML = `<div class="empty">${prtH(e.message)}</div>`; return; }
  const r = t.resumo, linhas = t.linhas.filter(l => !PRT.tSo || (PRT.tSo === 'aberto' ? l.em_aberto : !l.em_aberto));
  const n = v => v === null || v === undefined ? '—' : String(v).replace('.', ',');
  el.innerHTML = `<div class="imp-kpis prt-kpis">
      <div class="imp-kpi ok"><span>Média até entregar</span><strong>${n(r.media_dias_entregues)} dias</strong><small>${r.entregues} NF(s) entregues · máximo ${n(r.maximo_dias_entregues)} dias</small></div>
      <div class="imp-kpi ${r.em_aberto ? 'warn' : 'ok'}"><span>Ainda no almoxarifado</span><strong>${r.em_aberto}</strong><small>média ${n(r.media_dias_em_aberto)} dias · máximo ${n(r.maximo_dias_em_aberto)} dias</small></div></div>
    <div class="loc-filtros prt-filtros"><label class="prt-data">Chegada de <input type="date" value="${PRT.tIni}" onchange="PRT.tIni=this.value;prtRenderTempo()"></label>
      <label class="prt-data">até <input type="date" value="${PRT.tFim}" onchange="PRT.tFim=this.value;prtRenderTempo()"></label>
      <select onchange="PRT.tSo=this.value;prtRenderTempo()"><option value="">Todas</option><option value="aberto" ${PRT.tSo === 'aberto' ? 'selected' : ''}>Só as que ainda estão no almoxarifado</option><option value="entregue" ${PRT.tSo === 'entregue' ? 'selected' : ''}>Só as entregues</option></select>
      <a class="button ghost small" href="api.php?action=protocolos_tempos&csv=1&ini=${encodeURIComponent(PRT.tIni)}&fim=${encodeURIComponent(PRT.tFim)}">⬇ CSV</a></div>
    <div class="table-wrap"><table class="est-tabela"><thead><tr><th>NF</th><th>PC</th><th>Fornecedor</th><th>NF recebida</th><th>Chegada</th><th>Protocolo</th><th>Entregue</th><th>Dias no almoxarifado</th><th>Situação</th></tr></thead><tbody>
    ${linhas.map(l => `<tr><td><b>${prtH(l.nf)}</b>${l.serie ? ' / s.' + prtH(l.serie) : ''}</td><td>${prtH(l.pc)}</td><td>${prtH(l.fornecedor)}</td><td>${prtDt(l.nf_recebida_em)}</td><td title="${prtH(l.chegada_fonte)}">${prtDt(l.chegada)}</td><td>${prtH(l.protocolo) || '—'}</td><td>${prtDt(l.entregue_em)}</td>
      <td><b>${l.dias_almoxarifado}</b>${l.em_aberto ? ' <small>(até hoje)</small>' : ''}</td><td>${prtH(l.situacao)}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">Nenhuma NF no período.</td></tr>'}</tbody></table></div>
    <p class="muted"><small>Chegada = início do recebimento do pedido (material e nota físicos); se não houver, a data em que a NF entrou na Caixa de NFs. Entrega = data de entrega do protocolo ao Financeiro. Sem entrega, os dias contam até hoje.</small></p>`;
}

/* ---------- v3.82.0: NF de serviço (não passa pelo Recebimento de PC) ---------- */
function prtServico(id) {
  const s = id ? (PRT.p.servicos || []).find(x => x.id === id) : { fornecedor: '', cnpj: '', numeroNF: '', emissaoNF: '', valorNF: '', codigo_verificacao: '', pc: '', descricao: '', solicitante: '' };
  if (!s) return;
  const forn = [...new Set([...(PRT.p.fornecedores || []), ...(PRT.p.servicos || []).map(x => x.fornecedor)])].sort();
  const bg = prtModal(id ? 'Editar NF de serviço ' + prtH(id) : 'Nova NF de serviço', `<p class="muted" style="margin-top:0">Para nota de serviço (NFS-e) que não entra pelo Recebimento. Depois de salvar, ela aparece na lista de NFs sem protocolo para entrar no próximo protocolo.</p>
    <form class="rd-ass-campos prt-serv-form">
      <label>Prestador (quem emitiu)*<input name="fornecedor" required minlength="3" maxlength="120" list="prtFornList" value="${prtH(s.fornecedor)}"></label>
      <label>CNPJ/CPF do prestador<input name="cnpj" inputmode="numeric" maxlength="18" value="${prtH(s.cnpj)}" placeholder="Opcional"></label>
      <label>Número da NF*<input name="numeroNF" required maxlength="40" value="${prtH(s.numeroNF)}"></label>
      <label>Data de emissão<input name="emissaoNF" type="date" value="${prtH(s.emissaoNF)}"></label>
      <label>Valor (R$)*<input name="valorNF" required inputmode="decimal" value="${s.valorNF ? prtH(String(s.valorNF).replace('.', ',')) : ''}" placeholder="0,00"></label>
      <label>Código de verificação<input name="codigo_verificacao" maxlength="60" value="${prtH(s.codigo_verificacao)}" placeholder="Opcional"></label>
      <label>Pedido (PC)<input name="pc" type="number" min="1" value="${s.pc || ''}" placeholder="Se tiver"></label>
      <label>Solicitante / setor<input name="solicitante" maxlength="80" value="${prtH(s.solicitante)}" placeholder="Quem pediu o serviço"></label>
      <label style="grid-column:1/-1">Serviço prestado<input name="descricao" maxlength="300" value="${prtH(s.descricao)}" placeholder="Ex.: manutenção do compressor, frete, calibração…"></label>
      <datalist id="prtFornList">${forn.map(f => `<option value="${prtH(f)}">`).join('')}</datalist>
    </form>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button type="button" class="button primary" data-ok>Salvar NF de serviço</button></div>`, 680);
  bg.querySelector('[data-ok]').onclick = async function () {
    const f = bg.querySelector('form');
    if (!f.reportValidity()) return;
    this.disabled = true;
    const b = { id: id || '' }; ['fornecedor', 'cnpj', 'numeroNF', 'emissaoNF', 'valorNF', 'codigo_verificacao', 'pc', 'descricao', 'solicitante'].forEach(n => b[n] = f[n].value);
    try {
      const r = await prtPost('protocolos_servico_salvar', b);
      bg.remove(); prtToast(`NF de serviço ${r.servico.numeroNF} salva (${r.servico.id})`);
      if (!id && PRT.aba === 'novo') PRT.sel.add('S|' + r.servico.id);
      await protocolosInit();
    } catch (e) { prtToast(e.message, true); this.disabled = false; }
  };
}
async function prtServicoExcluir(id) {
  const s = (PRT.p.servicos || []).find(x => x.id === id); if (!s) return;
  if (!confirm(`Excluir a NF de serviço ${s.numeroNF} de ${s.fornecedor}?`)) return;
  try { await prtPost('protocolos_servico_excluir', { id }); prtToast('NF de serviço excluída'); PRT.sel.delete('S|' + id); await protocolosInit(); }
  catch (e) { prtToast(e.message, true); }
}
function prtRenderServicos() {
  const L = PRT.p.servicos || [], pode = prtPode('editar');
  prtEl('prtConteudo').innerHTML = `<div class="loc-filtros prt-filtros"><span class="muted">Notas de serviço (NFS-e) que não passam pelo Recebimento. Cadastre aqui e elas entram no protocolo como as outras NFs.</span><span style="flex:1"></span>
    ${pode ? '<button type="button" class="button primary" onclick="prtServico()">＋ NF de serviço</button>' : ''}</div>
    ${L.length ? `<div class="prt-scroll"><table class="orders-table prt-tab"><thead><tr><th>NF</th><th>Prestador</th><th>Serviço</th><th>Emissão</th><th>Valor</th><th>PC</th><th>Protocolo</th><th></th></tr></thead><tbody>
    ${L.map(s => `<tr><td data-l="NF"><b>${prtH(s.numeroNF)}</b><br><small class="muted">${prtH(s.id)}</small></td><td data-l="Prestador">${prtH(s.fornecedor)}${s.cnpj ? `<br><small class="muted">${prtH(s.cnpj)}</small>` : ''}</td>
      <td data-l="Serviço">${prtH(s.descricao || '—')}${s.solicitante ? `<br><small class="muted">${prtH(s.solicitante)}</small>` : ''}</td><td data-l="Emissão">${prtD(s.emissaoNF)}</td><td data-l="Valor">${prtR(prtNum(s.valorNF))}</td><td data-l="PC">${s.pc ? prtH(s.pc) : '—'}</td>
      <td data-l="Protocolo">${s.protocolo ? `<b>${prtH(s.protocolo)}</b>` : '<span class="est-badge warn">sem protocolo</span>'}</td>
      <td class="est-actions">${pode && !s.protocolo ? `<button class="button ghost small" onclick="prtServico('${prtH(s.id)}')">Editar</button> <button class="button ghost small" onclick="prtServicoExcluir('${prtH(s.id)}')">Excluir</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">Nenhuma NF de serviço cadastrada ainda.</div>'}`;
}
