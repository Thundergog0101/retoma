// What the client sees. The answer goes to the company through the client's own WhatsApp.
(() => {
  const { c, v, unpack } = Retoma, { esc } = v;
  const draw = (html) => { const d = new DOMParser().parseFromString(html, 'text/html'); document.title = d.title; document.body.className = d.body.className; document.body.replaceChildren(...d.body.childNodes); };
  function render() {
    const q = unpack(location.hash.slice(1));
    if (!q) return draw(v.page('Orçamento', '<section class="narrow"><h1>Link incompleto</h1><p>Peça para a empresa mandar o orçamento de novo.</p></section>', { bare: true, cls: 'public' }));
    const action = c.isExpired(q, new Date()) ? `<div class="done"><h2>Este orçamento venceu em ${c.brDate(q.valid_until)}</h2><p>Peça à empresa um valor atualizado.</p></div>`
      : `<form class="stack card" data-answer="aprovo"><label>Seu nome<input name="name" required maxlength="100" autocomplete="name"></label><button class="btn big">Aprovar por ${c.money(q.total)}</button><small>Abre o seu WhatsApp com a resposta pronta. É só enviar.</small></form>
      <details><summary>Não quero seguir</summary><form class="stack" data-answer="recuso"><label>Motivo (opcional)<textarea name="reason" rows="3" maxlength="500"></textarea></label><button class="btn ghost">Recusar pelo WhatsApp</button></form></details>`;
    draw(v.page(`Orçamento de ${q.company}`, `<article class="paper"><header><p class="company">${esc(q.company)}</p><h1>${esc(q.title)}</h1><p class="muted">Orçamento ${q.id} para ${esc(q.client)} · válido até ${c.brDate(q.valid_until)}</p></header>
      ${v.itemsTable(q)}${q.notes ? `<p class="notes">${esc(q.notes)}</p>` : ''}${action}
      <p><a href="https://wa.me/55${q.phone}" rel="noopener">Falar com a empresa: ${v.phoneFmt(q.phone)}</a></p></article><p class="by">Feito com Retoma</p>`, { bare: true, cls: 'public' }));
  }
  document.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = unpack(location.hash.slice(1)), f = new FormData(e.target), ref = `o orçamento ${q.id} (${q.title}), no valor de ${c.money(q.total)}`;
    const reason = String(f.get('reason') || '').trim();
    const text = e.target.dataset.answer === 'aprovo' ? `Oi! Aqui é ${String(f.get('name')).trim()}. Aprovo ${ref}.` : `Oi! Não vou seguir com ${ref}.${reason ? ` Motivo: ${reason}` : ''}`;
    location.href = c.waLink(q.phone, text);
  });
  window.addEventListener('hashchange', render);
  render();
})();
