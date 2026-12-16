/* v3.51.0 — gaveta de menu para celular e tablet */
(function () {
  const nav = document.querySelector('.sidebar .nav');
  const side = document.querySelector('.sidebar');
  if (!nav || !side || document.getElementById('navToggle')) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'navToggle'; btn.className = 'nav-toggle';
  btn.setAttribute('aria-controls', 'mainNav'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span class="nt-ico" aria-hidden="true">☰</span><span>Menu</span>';
  nav.id = 'mainNav';
  const head = document.createElement('div');
  head.className = 'nav-head';
  head.innerHTML = '<span>Menu principal</span><button type="button" aria-label="Fechar menu">✕</button>';
  nav.insertBefore(head, nav.firstChild);
  const back = document.createElement('div'); back.className = 'nav-backdrop';
  document.body.appendChild(back);
  side.appendChild(btn);
  const set = (on) => {
    nav.classList.toggle('open', on); back.classList.toggle('on', on);
    document.body.classList.toggle('nav-aberto', on); btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  };
  btn.addEventListener('click', () => set(!nav.classList.contains('open')));
  back.addEventListener('click', () => set(false));
  head.querySelector('button').addEventListener('click', () => set(false));
  nav.addEventListener('click', (e) => { if (e.target.closest('.nav-link')) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  window.addEventListener('resize', () => { if (window.innerWidth > 1030) set(false); });
})();

/* v3.51.0 — rótulos para as tabelas virarem cartões no celular (cada célula recebe o nome da coluna). */
(function () {
  const rotular = (box) => {
    const t = box.querySelector('table'); if (!t) return;
    const heads = [];
    t.querySelectorAll('thead th').forEach(th => { const n = parseInt(th.getAttribute('colspan') || '1', 10) || 1; const txt = (th.textContent || '').trim(); for (let i = 0; i < n; i++) heads.push(i === 0 ? txt : ''); });
    t.querySelectorAll('tbody tr').forEach(tr => {
      let col = 0;
      tr.querySelectorAll(':scope > td').forEach(td => { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[col] || ''); col += parseInt(td.getAttribute('colspan') || '1', 10) || 1; });
    });
  };
  const varrer = () => {
    document.querySelectorAll('.table-scroll').forEach(box => {
      if (box.nextElementSibling && box.nextElementSibling.classList.contains('mobile-cards')) return;   // já tem cartões próprios
      box.classList.add('cards-mobile'); rotular(box);
    });
  };
  let agendado = false;
  const agendar = () => { if (agendado) return; agendado = true; requestAnimationFrame(() => { agendado = false; varrer(); }); };
  new MutationObserver(agendar).observe(document.body, { childList: true, subtree: true });
  varrer();
})();

/* v3.78.1 — barra de atalhos no rodapé. Mostra só módulos que o perfil pode ver (os botões do menu escondidos por permissão ficam de fora). */
(function () {
  if (document.getElementById('rdDock')) return;
  const PREF = [['pedidos', '▤', 'Pedidos'], ['chegadas', '📥', 'Chegadas'], ['estoque', '▦', 'Estoque'], ['contagens', '🧮', 'Inventário'], ['ferramentas', '⚒', 'Ferramentas'], ['epi', '🦺', 'EPI'], ['obras', '🏗', 'Obras'], ['dashboard', '◫', 'Dashboard']];
  const dock = document.createElement('nav'); dock.id = 'rdDock'; dock.className = 'rd-dock'; dock.setAttribute('aria-label', 'Atalhos principais');
  document.body.appendChild(dock); document.body.classList.add('tem-dock');
  const visivel = (p) => { const b = document.querySelector('.nav-link[data-page="' + p + '"]'); return !!b && !b.hidden; };
  let sig = '';
  const montar = () => {
    const itens = PREF.filter(([p]) => visivel(p)).slice(0, 4);
    const novo = itens.map(i => i[0]).join(',');
    if (novo !== sig) {
      sig = novo;
      dock.innerHTML = itens.map(([p, ico, t]) => `<button type="button" data-dk="${p}"><span class="dk-ico" aria-hidden="true">${ico}</span><span class="dk-txt">${t}</span></button>`).join('')
        + '<button type="button" data-dk="__menu"><span class="dk-ico" aria-hidden="true">☰</span><span class="dk-txt">Menu</span></button>';
    }
    const ativo = (document.querySelector('.nav-link.active') || {}).dataset;
    dock.querySelectorAll('button[data-dk]').forEach(b => b.classList.toggle('on', !!ativo && b.dataset.dk === ativo.page));
    const mp = document.getElementById('menuNewOrders'); const bp = dock.querySelector('button[data-dk="pedidos"]');
    if (bp) { let bd = bp.querySelector('.dk-badge'); const n = mp && !mp.hidden ? (parseInt(mp.textContent, 10) || 0) : 0; if (n > 0) { if (!bd) { bd = document.createElement('span'); bd.className = 'dk-badge'; bp.appendChild(bd); } bd.textContent = n > 99 ? '99+' : n; } else if (bd) bd.remove(); }
  };
  dock.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dk]'); if (!b) return;
    if (b.dataset.dk === '__menu') { const t = document.getElementById('navToggle'); if (t) t.click(); return; }
    if (typeof goPage === 'function') { goPage(b.dataset.dk); window.scrollTo({ top: 0 }); }
  });
  // some quando o teclado está aberto (não cobre os campos)
  const campo = (t) => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(checkbox|radio|button|submit|file)$/.test(t.type || '');
  document.addEventListener('focusin', (e) => { if (campo(e.target)) document.body.classList.add('dock-off'); });
  document.addEventListener('focusout', () => { setTimeout(() => { if (!campo(document.activeElement)) document.body.classList.remove('dock-off'); }, 150); });
  // some com modal/gaveta/câmera abertos
  const sobreposto = () => !!document.querySelector('#rdBar, .modal-bg.on, .modal-bg.open, .drawer.on');
  let ag = false;
  const refresh = () => { if (ag) return; ag = true; requestAnimationFrame(() => { ag = false; montar(); dock.style.display = sobreposto() ? 'none' : ''; }); };
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  montar();
})();
