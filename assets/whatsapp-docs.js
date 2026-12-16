/* v3.78.1 — Documentos do ZIP do WhatsApp: NF-e, CT-e e boletos identificados pelo conteúdo. */
let wdState=null,wdFile=null;
const wdBrl=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const wdData=s=>s?String(s).slice(0,10).split('-').reverse().join('/'):'—';
const wdTipo={nfe:'NF-e',cte:'CT-e',cte_xml:'CT-e (XML)',boleto:'Boleto',sem_texto:'Sem texto (digitalizado)',outro:'Não reconhecido'};
function wdMsg(t,err){const e=document.getElementById('wdStatus');if(e){e.textContent=t;e.className='wa-import-message'+(err?' error':'')}}
function wdEscolher(){document.getElementById('wdFile').click()}
function wdArquivo(){wdFile=document.getElementById('wdFile').files[0]||null;document.getElementById('wdLabel').textContent=wdFile?wdFile.name:'Nenhum arquivo selecionado';document.getElementById('wdBtn').disabled=!wdFile;wdState=null;document.getElementById('wdResultado').hidden=true}
async function wdAnalisar(){
 if(!wdFile)return;const b=document.getElementById('wdBtn');b.disabled=true;b.textContent='Enviando…';
 try{
  const up=await rdUploadGrande(wdFile,{headers:waImportProtectedHeaders(),progresso:(p)=>{b.textContent=`Enviando… ${p}%`}});
  await wdAnalisarUp(up,b);
 }catch(e){if(typeof waImportHandleError==='function')waImportHandleError(e);wdMsg(e.message||'Falha ao analisar o ZIP.',true)}
 finally{b.disabled=false;b.textContent='Analisar documentos'}
}
async function wdAnalisarUp(up,b){
 {
  if(b)b.textContent='Classificando…';wdMsg('Lendo cada arquivo e identificando o tipo pelo conteúdo. Não feche esta página.');
  const fd=new FormData();fd.append('upload_id',up);
  const r=await api('wa_docs_analisar',{method:'POST',headers:waImportProtectedHeaders(),body:fd});
  wdState={token:r.token,docs:r.docs,sel:new Set(r.docs.filter(d=>['nfe','cte','cte_xml','boleto'].includes(d.tipo)&&!d.repetido).map(d=>d.id)),c:r.contagem};
  const c=r.contagem;
  document.getElementById('wdMetricas').innerHTML=[['NFs',c.nfe],['CT-es',c.cte+(c.cte_xml||0)],['Boletos',c.boleto],['Pedidos de compra',c.pc]].map(([a,n])=>`<div class="wa-metric"><strong>${number(n)}</strong><span>${html(a)}</span></div>`).join('');
  document.getElementById('wdNota').textContent=`${r.arquivos} arquivos lidos · ${c.pc} pedidos de compra (aparecem na prévia de pedidos acima) · ${c.sem_texto+(c.imagem||0)} imagens/PDFs sem texto · ${c.ignorado} ignorados (áudio, contatos, etc.) · ${r.duplicados} repetidos descartados.`;
  document.getElementById('wdResultado').hidden=false;wdRender();const pr=wdState.sel.size;wdMsg(pr?`Prévia pronta: ${pr} documento(s) marcado(s). NADA foi gravado ainda — confira e clique em “Gravar documentos selecionados”.`:'Nenhuma NF, CT-e ou boleto novo encontrado neste ZIP. Nada foi gravado.'+(c.sem_texto+(c.imagem||0)>0?' Os PDFs/imagens sem texto não são lidos aqui.':''),!pr);
 }
}
function wdRender(){
 const s=wdState;if(!s)return;
 const ord=['nfe','cte','cte_xml','boleto','sem_texto','outro'];
 document.getElementById('wdLista').innerHTML=s.docs.slice().sort((a,b)=>ord.indexOf(a.tipo)-ord.indexOf(b.tipo)).map(d=>{
  const ok=['nfe','cte','cte_xml','boleto'].includes(d.tipo),bo=d.boleto;
  const det=bo?` · ${wdBrl(bo.valor)} · venc. ${wdData(bo.vencimento)}${bo.beneficiario?' · '+html(bo.beneficiario):''}${bo.linha_ok?'':' · <b>linha digitável não confere</b>'}`:'';
  const quem=d.remetente?` · ${html(d.remetente)}${d.data?' em '+wdData(d.data):''}`:'';
  return `<label class="wa-import-row" style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid #2a4258"><input type="checkbox" ${ok?'':'disabled'} ${s.sel.has(d.id)?'checked':''} onchange="wdMarcar('${d.id}',this.checked)"><span><strong>${html(wdTipo[d.tipo]||d.tipo)}</strong> — ${html(d.nome)}${det}${quem}${d.repetido?' · <em>já importado</em>':''}${ok?'':' · <em>não será gravado</em>'}</span></label>`}).join('')||'<p>Nenhum documento encontrado.</p>';
 document.getElementById('wdQtd').textContent=`${s.sel.size} selecionados`;document.getElementById('wdConfirmar').disabled=!s.sel.size;
}
function wdMarcar(id,on){on?wdState.sel.add(id):wdState.sel.delete(id);wdRender()}
async function wdConfirmar(){
 const b=document.getElementById('wdConfirmar');b.disabled=true;
 try{
  const r=await api('wa_docs_confirmar',{method:'POST',headers:{'Content-Type':'application/json',...waImportProtectedHeaders()},body:JSON.stringify({token:wdState.token,ids:[...wdState.sel]})});
  const p=[];if(r.nfe)p.push(`${r.nfe} NF(s) na Caixa de NFs`);if(r.cte)p.push(`${r.cte} CT-e(s) em Rastreios`);if(r.boleto)p.push(`${r.boleto} boleto(s)`);
  const rep=r.nfe_repetida+r.cte_repetido+r.boleto_repetido;
  document.getElementById('wdResultado').hidden=true;wdState=null;
  wdMsg((p.join(' · ')||'Nada novo gravado')+(rep?` · ${rep} já existiam`:'')+(r.erros.length?` · ${r.erros.length} com erro: ${r.erros.slice(0,3).join(' | ')}`:''),r.erros.length>0&&!p.length);
  toast&&toast('Documentos do WhatsApp gravados.');wdBoletos();
 }catch(e){wdMsg(e.message,true);b.disabled=false}
}
async function wdBoletos(){
 const el=document.getElementById('wdBoletos');if(!el)return;
 try{
  const r=await api('wa_docs_boletos',{method:'POST',headers:waImportProtectedHeaders(),body:new FormData()});
  const bs=r.boletos||[],venc=bs.filter(b=>b.vencido).length,prox=bs.filter(b=>!b.pago&&!b.vencido&&b.dias!==null&&b.dias<=7).length;
  document.getElementById('wdBolResumo').textContent=bs.length?`${bs.length} boleto(s) · ${venc} vencido(s) · ${prox} vencem em até 7 dias`:'Nenhum boleto importado ainda.';
  el.innerHTML=bs.map(b=>{const cor=b.pago?'#8fd19e':b.vencido?'#ff8f8f':(b.dias!==null&&b.dias<=7?'#ffd37a':'#a8c5db');
   return `<div style="padding:8px 0;border-bottom:1px solid #2a4258"><strong style="color:${cor}">${b.pago?'Pago':b.vencido?'VENCIDO':'Em aberto'}</strong> — ${wdBrl(b.valor)} · venc. ${wdData(b.vencimento)}${b.dias!==null&&!b.pago?` (${b.dias<0?-b.dias+' dia(s) de atraso':b.dias===0?'hoje':'em '+b.dias+' dia(s)'})`:''}<br><small>${html(b.beneficiario||'Beneficiário não lido')}${b.nf?' · NF '+html(b.nf):''}${b.nf_numero?` · vinculado à NF ${html(b.nf_numero)} (${html(b.grau)})`:' · sem NF vinculada'} · ${html(b.arquivo)}${b.remetente?' · '+html(b.remetente):''}</small><br><small style="font-family:monospace">${html(b.linha)}</small><br><button class="button ghost small" onclick="wdPago('${b.id}',${b.pago?'false':'true'})">${b.pago?'Reabrir':'Marcar como pago'}</button> <button class="button ghost small" onclick="wdExcluir('${b.id}')">Excluir</button></div>`}).join('');
 }catch(e){el.textContent=''}
}
async function wdPago(id,pago){try{await api('wa_docs_boleto_pago',{method:'POST',headers:{'Content-Type':'application/json',...waImportProtectedHeaders()},body:JSON.stringify({id,pago})});wdBoletos()}catch(e){wdMsg(e.message,true)}}
async function wdExcluir(id){if(!confirm('Excluir este boleto da lista? (o arquivo original continua no seu WhatsApp)'))return;try{await api('wa_docs_boleto_excluir',{method:'POST',headers:{'Content-Type':'application/json',...waImportProtectedHeaders()},body:JSON.stringify({id})});wdBoletos()}catch(e){wdMsg(e.message,true)}}
document.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{try{if(waImportAccessToken)wdBoletos()}catch(e){}},1500));
