/* Recebimento Drilling — Requisição de EPI (v3.79.0)
 * Segurança do Trabalho solicita → Almoxarifado libera (com assinatura do colaborador) ou recusa.
 * Ficha de EPI por colaborador (NR-6). Catálogo com CA e vínculo opcional ao Estoque. */
'use strict';
const EPI = { p: null, aba: 'pendentes', q: '', st: '', catQ: '' };
const epiEl = id => document.getElementById(id);
const epiH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const epiD = s => s ? new Date(s.length <= 10 ? s + 'T12:00:00' : s).toLocaleDateString('pt-BR') : '—';
const epiDH = s => s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const epiN = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const EPI_COR = { PENDENTE: 'warn', LIBERADA: 'ok', PARCIAL: 'info', RECUSADA: 'danger', CANCELADA: '' };

async function epiApi(action, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (window.rdAuthCsrf) headers['X-RD-CSRF'] = window.rdAuthCsrf;
  const q = opts.query ? '&' + new URLSearchParams(opts.query) : '';
  const r = await fetch(`api.php?action=${action}${q}`, { cache: 'no-store', credentials: 'same-origin', ...opts, headers });
  let d; try { d = await r.json(); } catch { throw new Error('Resposta inválida do servidor'); }
  if (!r.ok || !d.ok) throw new Error(d.error || `Erro ${r.status}`);
  return d;
}
const epiPost = (a, b) => epiApi(a, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const epiToast = (m, e) => (typeof toast === 'function' ? toast(m, e) : alert(m));
const epiAbrir = (acao, id) => window.open(`api.php?action=${acao}&id=${encodeURIComponent(id)}`, '_blank', 'noopener');

function epiModal(titulo, html, largura) {
  const bg = document.createElement('div'); bg.className = 'rd-ass-bg';
  bg.innerHTML = `<div class="rd-ass" style="${largura ? 'width:min(' + largura + 'px,100%)' : ''}"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h2>${titulo}</h2><button type="button" class="icon-btn" data-x>×</button></div>${html}</div>`;
  document.body.appendChild(bg);
  bg.querySelectorAll('[data-x],[data-x2]').forEach(b => b.onclick = () => bg.remove());
  return bg;
}

async function epiInit() {
  try { EPI.p = await epiApi('epi_painel'); epiRender(); }
  catch (e) { epiEl('epiConteudo').innerHTML = `<div class="empty">${epiH(e.message)}</div>`; }
}
function epiAba(a) { EPI.aba = a; document.querySelectorAll('[data-epi-aba]').forEach(b => b.classList.toggle('active', b.dataset.epiAba === a)); epiRender(); }

function epiRender() {
  const p = EPI.p, k = p.kpis;
  epiEl('epiNovo').hidden = !p.pode.solicitar;
  epiEl('epiKpis').innerHTML = `
    <div class="imp-kpi ${k.pendentes ? 'warn' : ''}"><span>Aguardando almoxarifado</span><strong>${k.pendentes}</strong></div>
    <div class="imp-kpi ok"><span>Entregues no mês</span><strong>${epiN(k.entregues_mes)}</strong><small>unidades</small></div>
    <div class="imp-kpi"><span>EPIs no catálogo</span><strong>${k.epis}</strong></div>
    <div class="imp-kpi ${k.sem_contagem ? 'warn' : ''}"><span title="Estes EPIs ainda não foram contados: a entrega é registrada, mas não baixa saldo do Estoque.">Sem controle de saldo</span><strong>${k.sem_contagem}</strong></div>
    <div class="imp-kpi ${k.ca_alerta ? 'bad' : ''}"><span>CA vencido ou a vencer</span><strong>${k.ca_alerta}</strong></div>`;
  const pend = epiEl('epiAbaPend'); if (pend) pend.textContent = `Aguardando${k.pendentes ? ' (' + k.pendentes + ')' : ''}`;
  if (EPI.aba === 'pendentes') return epiRenderReqs(p.pendentes, 'Nenhuma requisição aguardando o almoxarifado.');
  if (EPI.aba === 'historico') return epiRenderHistorico();
  if (EPI.aba === 'colaboradores') return epiRenderColaboradores();
  return epiRenderCatalogo();
}

function epiLinha(r) {
  const p = EPI.p.pode;
  const acoes = [];
  if (r.status === 'PENDENTE' && p.liberar) acoes.push(`<button class="button primary small" onclick="epiLiberar('${epiH(r.id)}')">Liberar</button>`, `<button class="button ghost small" onclick="epiRecusar('${epiH(r.id)}')">Recusar</button>`);
  if (r.status === 'PENDENTE' && p.solicitar && !p.liberar) acoes.push(`<button class="button ghost small" onclick="epiCancelar('${epiH(r.id)}')">Cancelar</button>`);
  if (r.status === 'LIBERADA' || r.status === 'PARCIAL') acoes.push(`<button class="button ghost small" onclick="epiAbrir('epi_comprovante','${epiH(r.id)}')">Comprovante</button>`);
  acoes.push(`<button class="button ghost small" onclick="epiFicha('${epiH(r.colaborador_id)}')">Ficha</button>`);
  const itens = r.itens.map(i => {
    const lib = (r.status === 'LIBERADA' || r.status === 'PARCIAL') && i.qtd_liberada !== i.qtd ? ` <small class="muted">(entregue ${epiN(i.qtd_liberada)})</small>` : '';
    return `${epiN(i.qtd)}× ${epiH(i.nome)}${i.tamanho ? ' · <b>' + epiH(i.tamanho) + '</b>' : ''}${lib}`;
  }).join('<br>');
  return `<tr><td><code>${epiH(r.id)}</code><br><small class="muted">${epiDH(r.criado_em)}</small></td>
    <td><b>${epiH(r.colaborador)}</b><br><small class="muted">${epiH(r.funcao || r.setor || '')}</small></td>
    <td>${itens}${r.observacao ? `<br><small class="muted">Obs.: ${epiH(r.observacao)}</small>` : ''}</td>
    <td>${epiD(r.data)}<br><small class="muted">${epiH(r.motivo_nome)}</small></td>
    <td><span class="est-badge ${EPI_COR[r.status] || ''}">${epiH(r.status_nome)}</span>${r.dias_aguardando ? `<br><small class="muted">há ${r.dias_aguardando} dia(s)</small>` : ''}
      <br><small class="muted">por ${epiH(r.solicitado_por)}${r.atendido_por ? ' · atendido por ' + epiH(r.atendido_por) : ''}</small>${r.recusa_motivo ? `<br><small>Motivo: ${epiH(r.recusa_motivo)}</small>` : ''}</td>
    <td class="est-actions">${acoes.join(' ')}</td></tr>`;
}
function epiTabela(linhas, vazio) {
  return `<div class="table-panel"><div class="table-scroll"><table class="orders-table">
    <thead><tr><th>Requisição</th><th>Colaborador</th><th>EPIs</th><th>Data / motivo</th><th>Situação</th><th></th></tr></thead>
    <tbody>${linhas.map(epiLinha).join('') || `<tr><td colspan="6" class="empty">${vazio}</td></tr>`}</tbody></table></div></div>`;
}
function epiRenderReqs(l, vazio) { epiEl('epiConteudo').innerHTML = epiTabela(l, vazio); }

function epiRenderHistorico() {
  epiEl('epiConteudo').innerHTML = `<div class="fun-top"><input type="search" placeholder="Buscar colaborador, EPI ou nº" value="${epiH(EPI.q)}" oninput="EPI.q=this.value;epiFiltrarHist()">
    <select onchange="EPI.st=this.value;epiFiltrarHist()"><option value="">Todas as situações</option>${Object.entries(EPI.p.status).map(([k, n]) => `<option value="${k}" ${k === EPI.st ? 'selected' : ''}>${epiH(n)}</option>`).join('')}</select></div><div id="epiHist"></div>`;
  epiFiltrarHist();
}
function epiFiltrarHist() {
  const q = EPI.q.toLowerCase();
  const l = EPI.p.recentes.filter(r => (!EPI.st || r.status === EPI.st) && (!q || [r.id, r.colaborador, r.funcao, ...r.itens.map(i => i.nome)].join(' ').toLowerCase().includes(q)));
  epiEl('epiHist').innerHTML = epiTabela(l, 'Nada encontrado.');
}

function epiRenderColaboradores() {
  const ent = {};
  EPI.p.recentes.forEach(r => { if (r.status === 'LIBERADA' || r.status === 'PARCIAL') { const e = ent[r.colaborador_id] ||= { n: 0, ult: '' }; e.n++; if ((r.atendido_em || '') > e.ult) e.ult = r.atendido_em; } });
  epiEl('epiConteudo').innerHTML = `<div class="fun-top"><input type="search" id="epiColQ" placeholder="Buscar colaborador ou função" oninput="epiFiltrarCol()"></div><div class="table-panel"><div class="table-scroll"><table class="orders-table">
    <thead><tr><th>Colaborador</th><th>Função</th><th>Entregas</th><th>Última entrega</th><th></th></tr></thead><tbody id="epiColT"></tbody></table></div></div>`;
  EPI.ent = ent; epiFiltrarCol();
}
function epiFiltrarCol() {
  const q = (epiEl('epiColQ')?.value || '').toLowerCase();
  epiEl('epiColT').innerHTML = EPI.p.funcionarios.filter(f => !q || (f.nome + ' ' + f.funcao).toLowerCase().includes(q)).map(f => {
    const e = EPI.ent[f.id] || { n: 0, ult: '' };
    return `<tr><td><b>${epiH(f.nome)}</b></td><td>${epiH(f.funcao || '—')}</td><td>${e.n}</td><td>${e.ult ? epiD(e.ult) : '—'}</td>
      <td class="est-actions"><button class="button ghost small" onclick="epiFicha('${epiH(f.id)}')">Ficha de EPI</button>${EPI.p.pode.solicitar ? ` <button class="button ghost small" onclick="epiNova('${epiH(f.id)}')">＋ Requisição</button>` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">Nenhum colaborador encontrado.</td></tr>';
}

/* ---------------- catálogo ---------------- */
function epiRenderCatalogo() {
  const pode = EPI.p.pode.catalogo;
  epiEl('epiConteudo').innerHTML = `<div class="fun-top"><input type="search" placeholder="Buscar EPI ou CA" value="${epiH(EPI.catQ)}" oninput="EPI.catQ=this.value;epiFiltrarCat()"><span style="flex:1"></span>
    ${pode ? '<button class="button primary" onclick="epiEditar()">＋ Novo EPI</button>' : ''}</div>
    <p class="muted" style="margin:0 0 10px">Enquanto um EPI estiver <b>sem controle de saldo</b>, a entrega fica registrada (com assinatura) mas não baixa o Estoque. Depois de contar o EPI no Inventário, vincule o código do Estoque e ligue o controle de saldo.</p>
    <div class="table-panel"><div class="table-scroll"><table class="orders-table"><thead><tr><th>EPI</th><th>CA</th><th>Tamanhos</th><th>Estoque</th><th>Troca a cada</th><th></th></tr></thead><tbody id="epiCatT"></tbody></table></div></div>`;
  epiFiltrarCat();
}
function epiFiltrarCat() {
  const q = EPI.catQ.toLowerCase(), pode = EPI.p.pode.catalogo;
  const caB = { VENCIDO: '<span class="est-badge danger">CA vencido</span>', VENCE_EM_BREVE: '<span class="est-badge warn">CA vence em breve</span>', OK: '' };
  epiEl('epiCatT').innerHTML = EPI.p.catalogo.filter(e => !q || (e.nome + ' ' + e.ca).toLowerCase().includes(q)).map(e => `<tr class="${e.ativo ? '' : 'muted'}">
    <td><b>${epiH(e.nome)}</b> <small class="muted">${epiH(e.id)}</small>${e.ativo ? '' : ' <span class="est-badge">inativo</span>'}${e.origem === 'pedidos-recebidos' ? `<br><small class="muted">dos pedidos recebidos${(e.pedidos || []).length ? ' · PC ' + epiH(e.pedidos.join(', ')) : ''}${e.qtd_recebida ? ' · ' + epiN(e.qtd_recebida) + ' ' + epiH(e.unidade) + ' recebidos' : ''}</small>` : ''}</td>
    <td>${epiH(e.ca || '—')}${e.ca_validade ? `<br><small class="muted">válido até ${epiD(e.ca_validade)}</small> ` : ''}${caB[e.ca_situacao] || ''}</td>
    <td>${epiH((e.tamanhos || []).join(', ') || '—')}</td>
    <td>${e.controla_saldo ? '<span class="est-badge ok">controla saldo</span>' : '<span class="est-badge warn">sem controle de saldo</span>'}${epiCodigosTxt(e)}</td>
    <td>${e.vida_util_dias ? e.vida_util_dias + ' dias' : '—'}</td>
    <td class="est-actions">${pode ? `<button class="button ghost small" onclick="epiEditar('${epiH(e.id)}')">Editar</button>` : ''}</td></tr>`).join('')
    || `<tr><td colspan="6" class="empty">Nenhum EPI cadastrado.${pode ? ' Use “Novo EPI”.' : ''}</td></tr>`;
}

/** Códigos do Estoque do EPI (geral e por tamanho) com o saldo que o sistema mostra hoje. */
function epiCodigosTxt(e) {
  const pre = e.controla_saldo ? 'saldo' : 'saldo no sistema', por = e.codigos_tamanho || {}, sal = e.saldos_tamanho || {};
  const l = [];
  if (e.codigo_estoque) l.push(`<code>${epiH(e.codigo_estoque)}</code> · ${pre} ${epiN(e.saldo_estoque)}`);
  Object.keys(por).forEach(t => l.push(`<b>${epiH(t)}</b> <code>${epiH(por[t])}</code> · ${pre} ${epiN(sal[t])}`));
  return l.length ? '<br><small>' + l.join('<br>') + '</small>' : '';
}
function epiPorTamTxt(o) { return Object.entries(o || {}).map(([t, c]) => t + '=' + c).join('; '); }
function epiPorTamLer(s) {
  const o = {};
  String(s || '').split(/[;\n]+/).forEach(p => { const m = p.split('='); if (m.length === 2 && m[0].trim() && m[1].trim()) o[m[0].trim().toUpperCase()] = m[1].trim(); });
  return o;
}

function epiEditar(id) {
  const e = id ? EPI.p.catalogo.find(x => x.id === id) : { nome: '', ca: '', ca_validade: '', unidade: 'UN', tamanhos: [], vida_util_dias: 0, codigo_estoque: '', controla_saldo: false, ativo: true, observacao: '' };
  const bg = epiModal(id ? 'Editar EPI' : 'Novo EPI', `<form class="epi-form">
    <div class="rd-ass-campos"><label>Nome do EPI*<input name="nome" required minlength="3" value="${epiH(e.nome)}" placeholder="Ex.: LUVA DE VAQUETA"></label>
      <label>Nº do CA<input name="ca" inputmode="numeric" value="${epiH(e.ca)}" placeholder="Certificado de Aprovação"></label>
      <label>Validade do CA<input name="ca_validade" type="date" value="${epiH(e.ca_validade)}"></label>
      <label>Unidade<input name="unidade" value="${epiH(e.unidade)}" maxlength="8"></label>
      <label>Tamanhos (separe por vírgula)<input name="tamanhos" value="${epiH((e.tamanhos || []).join(', '))}" placeholder="Ex.: P, M, G, GG ou 38, 40, 42"></label>
      <label>Troca prevista a cada (dias)<input name="vida_util_dias" type="number" min="0" max="3650" value="${e.vida_util_dias || ''}" placeholder="Opcional"></label></div>
    <fieldset class="epi-estoque"><legend>Vínculo com o Estoque</legend>
      <label>Código no Estoque<input name="codigo_estoque" value="${epiH(e.codigo_estoque)}" placeholder="Busque abaixo ou digite (ex.: UC000123)"></label>
      <label>Código por tamanho (opcional)<input name="codigos_tamanho" value="${epiH(epiPorTamTxt(e.codigos_tamanho))}" placeholder="Ex.: 41=UC000210; 42=UC000211"></label>
      <input type="search" class="epi-busca-est" placeholder="Buscar no Estoque por nome ou código (prioriza Uniformes/EPI)"><div class="epi-busca-res"></div>
      <label class="rd-ass-aceite"><input type="checkbox" name="controla_saldo" ${e.controla_saldo ? 'checked' : ''}> Controlar saldo: a liberação dá saída no Estoque (ligue só depois de contar este EPI)</label></fieldset>
    <label style="display:grid;gap:4px">Observação<input name="observacao" value="${epiH(e.observacao)}" maxlength="300"></label>
    ${id ? `<label class="rd-ass-aceite"><input type="checkbox" name="ativo" ${e.ativo ? 'checked' : ''}> Ativo (aparece para requisição)</label>` : ''}
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button class="button primary">Salvar</button></div></form>`, 760);
  bg.querySelector('[data-x2]').onclick = () => bg.remove();
  const f = bg.querySelector('form'), res = bg.querySelector('.epi-busca-res');
  let t = null;
  bg.querySelector('.epi-busca-est').oninput = ev => {
    clearTimeout(t); const q = ev.target.value.trim();
    if (q.length < 2) { res.innerHTML = ''; return; }
    t = setTimeout(async () => {
      try {
        const r = await epiApi('epi_estoque_busca', { query: { q } });
        res.innerHTML = r.itens.map(i => `<button type="button" class="epi-op" data-c="${epiH(i.codigo)}"><code>${epiH(i.codigo)}</code> ${epiH(i.descricao)} <small class="muted">saldo ${epiN(i.saldo)} ${epiH(i.unidade)}</small></button>`).join('') || '<small class="muted">Nada no Estoque com esse nome.</small>';
        res.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { f.codigo_estoque.value = b.dataset.c; res.innerHTML = ''; });
      } catch (e) { res.innerHTML = `<small>${epiH(e.message)}</small>`; }
    }, 250);
  };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const b = { id: id || '', nome: f.nome.value, ca: f.ca.value, ca_validade: f.ca_validade.value, unidade: f.unidade.value, tamanhos: f.tamanhos.value,
      vida_util_dias: f.vida_util_dias.value || 0, codigo_estoque: f.codigo_estoque.value.trim(), codigos_tamanho: epiPorTamLer(f.codigos_tamanho.value),
      controla_saldo: f.controla_saldo.checked, observacao: f.observacao.value };
    if (id) b.ativo = f.ativo.checked;
    try { await epiPost('epi_salvar', b); bg.remove(); epiToast('EPI salvo.'); await epiInit(); }
    catch (e) { epiToast(e.message, true); }
  };
}

/* ---------------- nova requisição (Segurança do Trabalho) ---------------- */
function epiNova(fidPre) {
  const cat = EPI.p.catalogo.filter(e => e.ativo);
  if (!cat.length) { epiToast('Cadastre os EPIs no catálogo antes (aba Catálogo de EPI).', true); return; }
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const pre = fidPre ? EPI.p.funcionarios.find(f => f.id === fidPre) : null;
  const bg = epiModal('Nova requisição de EPI', `<form class="epi-form" autocomplete="off">
    <div class="rd-ass-campos">
      <label>Colaborador*<input name="colab" list="epiFuncList" required placeholder="Digite para buscar" value="${pre ? epiH(pre.nome) : ''}"></label>
      <label>Data*<input name="data" type="date" required value="${hoje}"></label>
      <label>Motivo*<select name="motivo" required><option value="">Selecione…</option>${Object.entries(EPI.p.motivos).map(([k, n]) => `<option value="${k}">${epiH(n)}</option>`).join('')}</select></label></div>
    <datalist id="epiFuncList">${EPI.p.funcionarios.map(f => `<option value="${epiH(f.nome)}">${epiH(f.funcao || f.setor || '')}</option>`).join('')}</datalist>
    <div class="rd-ass-status epi-colab-info" aria-live="polite"></div>
    <div class="epi-itens"></div>
    <button type="button" class="button ghost small epi-add">＋ Adicionar EPI</button>
    <label style="display:grid;gap:4px;margin-top:8px">Observação (opcional)<input name="observacao" maxlength="400" placeholder="Ex.: colaborador novo, inicia amanhã na obra"></label>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button class="button primary">Enviar ao almoxarifado</button></div></form>`, 780);
  bg.querySelector('[data-x2]').onclick = () => bg.remove();
  const f = bg.querySelector('form'), box = bg.querySelector('.epi-itens'), info = bg.querySelector('.epi-colab-info');
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  const achar = () => EPI.p.funcionarios.find(x => norm(x.nome) === norm(f.colab.value));
  const mostraColab = () => { const c = achar(); info.className = 'rd-ass-status epi-colab-info ' + (c ? 'ok' : f.colab.value.trim() ? 'bad' : ''); info.textContent = c ? '✓ ' + c.nome + (c.funcao ? ' · ' + c.funcao : '') : f.colab.value.trim() ? 'Escolha um nome da lista de funcionários.' : ''; };
  f.colab.oninput = mostraColab; mostraColab();
  const opcoes = cat.map(e => `<option value="${epiH(e.id)}">${epiH(e.nome)}${e.ca ? ' · CA ' + epiH(e.ca) : ''}</option>`).join('');
  const addLinha = () => {
    const d = document.createElement('div'); d.className = 'epi-linha';
    d.innerHTML = `<select data-epi required><option value="">EPI…</option>${opcoes}</select><select data-tam hidden></select><input data-qtd type="number" min="1" step="1" value="1" required aria-label="Quantidade"><button type="button" class="icon-btn" title="Remover">×</button>`;
    const sEpi = d.querySelector('[data-epi]'), sTam = d.querySelector('[data-tam]');
    sEpi.onchange = () => { const e = cat.find(x => x.id === sEpi.value); const t = (e && e.tamanhos) || []; sTam.hidden = !t.length; sTam.required = !!t.length; sTam.innerHTML = '<option value="">Tamanho…</option>' + t.map(x => `<option>${epiH(x)}</option>`).join(''); };
    d.querySelector('button').onclick = () => { d.remove(); if (!box.children.length) addLinha(); };
    box.appendChild(d);
  };
  bg.querySelector('.epi-add').onclick = addLinha; addLinha();
  f.onsubmit = async ev => {
    ev.preventDefault();
    const c = achar(); if (!c) { epiToast('Escolha o colaborador na lista.', true); f.colab.focus(); return; }
    const itens = [...box.querySelectorAll('.epi-linha')].map(d => ({ epi_id: d.querySelector('[data-epi]').value, tamanho: d.querySelector('[data-tam]').value, qtd: d.querySelector('[data-qtd]').value }));
    const btn = f.querySelector('button.primary'); btn.disabled = true;
    try {
      const r = await epiPost('epi_solicitar', { colaborador_id: c.id, data: f.data.value, motivo: f.motivo.value, observacao: f.observacao.value, itens });
      bg.remove(); epiToast(`Requisição ${r.requisicao.id} enviada ao almoxarifado.`); EPI.aba = 'pendentes'; epiAba('pendentes'); await epiInit();
    } catch (e) { epiToast(e.message, true); btn.disabled = false; }
  };
}

async function epiCancelar(id) {
  const m = prompt('Cancelar a requisição ' + id + '? Informe o motivo (opcional):', '');
  if (m === null) return;
  try { await epiPost('epi_cancelar', { id, motivo: m }); epiToast('Requisição cancelada.'); await epiInit(); } catch (e) { epiToast(e.message, true); }
}
async function epiRecusar(id) {
  const m = prompt('Recusar a requisição ' + id + '. Motivo (a Segurança do Trabalho verá):', '');
  if (m === null) return;
  try { await epiPost('epi_recusar', { id, motivo: m }); epiToast('Requisição recusada.'); await epiInit(); } catch (e) { epiToast(e.message, true); }
}

/* ---------------- liberação (Almoxarifado) ---------------- */
function epiLiberar(id) {
  const r = EPI.p.pendentes.find(x => x.id === id); if (!r) return;
  const cat = Object.fromEntries(EPI.p.catalogo.map(e => [e.id, e]));
  const bg = epiModal('Liberar EPI · ' + epiH(r.id), `<p><b>${epiH(r.colaborador)}</b>${r.funcao ? ' · ' + epiH(r.funcao) : ''}<br><small class="muted">${epiH(r.motivo_nome)} · pedido por ${epiH(r.solicitado_por)} em ${epiDH(r.criado_em)}</small></p>
    <div class="table-panel"><table class="orders-table"><thead><tr><th>EPI</th><th>Pedido</th><th>Entregar</th><th>Estoque</th></tr></thead><tbody>${r.itens.map((i, n) => {
      const e = cat[i.epi_id] || {};
      const sal = i.tamanho && e.saldos_tamanho && i.tamanho in e.saldos_tamanho ? e.saldos_tamanho[i.tamanho] : e.saldo_estoque;
      const est = e.controla_saldo ? `<span class="est-badge ${Number(sal) >= i.qtd ? 'ok' : 'danger'}">saldo ${epiN(sal)}</span>` : '<span class="est-badge warn" title="Registra a entrega sem baixar o Estoque">sem baixa</span>';
      return `<tr><td>${epiH(i.nome)}${i.tamanho ? ' · <b>' + epiH(i.tamanho) + '</b>' : ''}<br><small class="muted">CA ${epiH(i.ca || '—')}</small></td><td>${epiN(i.qtd)}</td>
        <td><input type="number" data-i="${n}" min="0" max="${i.qtd}" step="1" value="${i.qtd}" style="width:80px"></td><td>${est}</td></tr>`;
    }).join('')}</tbody></table></div>
    <label style="display:grid;gap:4px;margin-top:8px">Observação do almoxarifado (opcional)<input name="obs" maxlength="300"></label>
    <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Cancelar</button><button type="button" class="button primary" data-ok>Seguir para assinatura do colaborador</button></div>`, 760);
  bg.querySelector('[data-x2]').onclick = () => bg.remove();
  bg.querySelector('[data-ok]').onclick = async () => {
    const liberar = {}; bg.querySelectorAll('[data-i]').forEach(inp => liberar[inp.dataset.i] = inp.value || 0);
    const obs = bg.querySelector('[name=obs]').value;
    const resumo = r.itens.map((i, n) => `${epiN(liberar[n])}× ${epiH(i.nome)}${i.tamanho ? ' (' + epiH(i.tamanho) + ')' : ''}`).join('<br>');
    bg.hidden = true;
    const assinatura = typeof rdAssinar === 'function' ? await rdAssinar({ titulo: 'Assinatura do colaborador que recebe o EPI', resumo: resumo + '<br><small>Declaro ter recebido os EPIs e as orientações de uso (NR-6).</small>', nome: r.colaborador }) : null;
    if (!assinatura) { bg.hidden = false; return; }
    try {
      const x = await epiPost('epi_liberar', { id, liberar, observacao: obs, assinatura });
      bg.remove(); epiToast(`EPI liberado · ${x.requisicao.id}`); epiAbrir('epi_comprovante', x.requisicao.id); await epiInit();
    } catch (e) { bg.hidden = false; epiToast(e.message, true); }
  };
}

/* ---------------- ficha do colaborador ---------------- */
async function epiFicha(fid) {
  try {
    const x = await epiApi('epi_ficha', { query: { id: fid } });
    const f = x.funcionario, hoje = new Date().toISOString().slice(0, 10);
    epiModal('Ficha de EPI · ' + epiH(f.nome), `<p class="muted" style="margin-top:0">${epiH([f.funcao, f.setor, f.matricula && 'Matrícula ' + f.matricula].filter(Boolean).join(' · ') || '—')}</p>
      <div class="table-panel"><div class="table-scroll"><table class="orders-table"><thead><tr><th>Data</th><th>EPI</th><th>CA</th><th>Qtd</th><th>Motivo</th><th>Troca prevista</th></tr></thead><tbody>
      ${x.entregas.map(e => `<tr><td>${epiD(e.data)}</td><td>${epiH(e.epi)}${e.tamanho ? ' · ' + epiH(e.tamanho) : ''}</td><td>${epiH(e.ca || '—')}</td><td>${epiN(e.qtd)} ${epiH(e.unidade)}</td><td>${epiH(e.motivo)}</td>
        <td>${e.troca_prevista ? (e.troca_prevista < hoje ? `<span class="est-badge warn">${epiD(e.troca_prevista)}</span>` : epiD(e.troca_prevista)) : '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Nenhuma entrega registrada.</td></tr>'}
      </tbody></table></div></div>
      <div class="rd-ass-acoes"><button type="button" class="button ghost" data-x2>Fechar</button>${EPI.p.pode.solicitar ? `<button type="button" class="button ghost" data-nova>＋ Requisição</button>` : ''}<button type="button" class="button primary" data-print>Imprimir ficha (NR-6)</button></div>`, 860)
      .querySelector('.rd-ass-acoes').addEventListener('click', ev => {
        const b = ev.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-print')) epiAbrir('epi_ficha_imprimir', fid);
        if (b.hasAttribute('data-nova')) { b.closest('.rd-ass-bg').remove(); epiNova(fid); }
      });
  } catch (e) { epiToast(e.message, true); }
}
