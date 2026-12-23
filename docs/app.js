// Free test version: same rules and screens as the server, with the data kept in this device.
(() => {
  const { c, v, pack } = Retoma, KEY = 'retoma-teste-1', MAX_LINK = 3500;
  const home = document.body.innerHTML, homeTitle = document.title;
  const base = location.href.split('#')[0].replace(/[^/]*$/, '');
  const { esc } = v;
  let db = null, stale = false, installEvent = null;

  const valid = (d) => d && typeof d === 'object' && d.user && c.parsePhone(d.user.phone) && typeof d.user.company === 'string' && Number.isSafeInteger(d.next) && Array.isArray(d.quotes)
    && d.quotes.every((q) => q && Number.isSafeInteger(q.id) && q.id < d.next && Number.isSafeInteger(q.total) && Number.isSafeInteger(q.discount) && Number.isSafeInteger(q.contacts) && Number.isSafeInteger(q.version) && ['aberto', 'aprovado', 'recusado'].includes(q.status) && c.parsePhone(q.client_phone)
      && [q.client, q.title, q.notes, q.items].every((s) => typeof s === 'string') && c.isDate(q.valid_until) && (q.next_contact === null || c.isDate(q.next_contact)) && (() => { try { return JSON.parse(q.items).every((i) => typeof i.desc === 'string' && Number.isSafeInteger(i.qty) && Number.isSafeInteger(i.price) && Number.isSafeInteger(i.total)); } catch { return false; } })());
  const read = () => { try { const d = JSON.parse(localStorage.getItem(KEY)); return valid(d) ? d : null; } catch { return null; } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { db = read(); throw new c.UserError('O aparelho não deixou salvar. Saia da aba anônima ou libere espaço.'); } };
  const link = (q) => `${base}orcamento/#${pack(db.user, q)}`;
  const wa = (q) => c.waLink(q.client_phone, c.message(q, db.user.company, link(q), new Date()));
  const go = (path) => { if (location.hash === '#' + path) render(); else location.hash = path; };
  const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  function show(html) {
    const d = new DOMParser().parseFromString(html, 'text/html');
    d.querySelectorAll('a[href^="/"]').forEach((a) => { a.setAttribute('href', '#' + a.getAttribute('href')); });
    d.querySelectorAll('a[href^="?"]').forEach((a) => { a.setAttribute('href', '#/orcamentos' + a.getAttribute('href')); });
    d.querySelectorAll('form[action="/sair"], a[href="#/termos"]').forEach((x) => x.remove());
    document.title = d.title; document.body.className = d.body.className;
    document.body.replaceChildren(...d.body.childNodes);
    window.retomaForm();
    const b = document.querySelector('#install');
    if (b && installEvent) { b.hidden = false; b.onclick = () => { installEvent.prompt(); installEvent = null; b.hidden = true; }; }
    scrollTo(0, 0);
  }

  const start = (error, val = () => '') => v.page('Começar', `<section class="narrow"><h1>Comece agora</h1>${error ? `<p class="alert" role="alert">${esc(error)}</p>` : ''}
    <p>Sem senha e sem cadastro. Os dados ficam só neste aparelho.</p>
    <form method="post" action="/comecar" class="stack"><label>Nome da empresa<input name="company" required maxlength="80" autocomplete="organization" value="${esc(val('company'))}"></label>
    <label>WhatsApp da empresa<input name="phone" required inputmode="tel" autocomplete="tel-national" placeholder="(11) 91234-5678" value="${esc(val('phone'))}"><small>É por aqui que o cliente responde.</small></label>
    <button class="btn big">Criar meu painel</button></form>
    <details><summary>Já tenho uma cópia dos dados</summary><form method="post" action="/importar" class="stack"><label>Arquivo salvo pelo Retoma<input type="file" name="file" accept=".json,application/json" required></label><button class="btn ghost">Restaurar</button></form></details></section>`, { bare: true });

  const account = ({ ok, error } = {}) => v.page('Conta', `<h1>Conta</h1>${error ? `<p class="alert" role="alert">${esc(error)}</p>` : ''}${ok ? `<p class="alert good" role="status">${esc(ok)}</p>` : ''}
    <section class="card"><h2>Versão de teste</h2><p>É grátis. Seus orçamentos ficam só neste aparelho: se você limpar os dados do navegador, eles somem. Guarde uma cópia de vez em quando.</p><div class="actions"><button class="btn" type="button" id="export">Salvar uma cópia</button><a class="btn ghost" href="/instalar">Instalar no celular</a></div></section>
    <section class="card"><h2>Empresa</h2><form method="post" action="/conta" class="stack"><label>Nome<input name="company" required maxlength="80" value="${esc(db.user.company)}"></label><label>WhatsApp<input name="phone" required inputmode="tel" value="${esc(v.phoneFmt(db.user.phone))}"></label><button class="btn">Salvar</button></form></section>
    <section class="card"><h2>Restaurar uma cópia</h2><form method="post" action="/importar" class="stack"><p>A cópia substitui tudo o que está neste aparelho.</p><label>Arquivo<input type="file" name="file" accept=".json,application/json" required></label><button class="btn ghost" data-confirm="Trocar os dados deste aparelho pelos da cópia?">Restaurar</button></form></section>
    <form method="post" action="/apagar"><button class="link danger" data-confirm="Apagar a empresa e todos os orçamentos deste aparelho? Não dá para desfazer.">Apagar tudo</button></form>`, { user: db.user });

  const privacy = () => v.page('Privacidade', `<section class="narrow prose"><h1>Privacidade</h1>
    <h2>Seus orçamentos</h2><p>Ficam guardados só no seu aparelho. O Retoma não recebe nem consegue ver esses dados.</p>
    <h2>O link do cliente</h2><p>O orçamento vai dentro do próprio link. Quem tiver o link consegue ler o orçamento, então mande só para o seu cliente.</p>
    <h2>A resposta</h2><p>Quando o cliente aprova ou recusa, a resposta sai pelo WhatsApp dele direto para a empresa.</p>
    <h2>Hospedagem</h2><p>A página fica no GitHub, que pode registrar o endereço de internet de quem acessa. Não usamos cookies nem anúncios.</p>
    <p><a class="btn" href="/">Voltar</a></p></section>`, { bare: true });

  function dashboard() {
    const now = new Date(), t = c.today(now), qs = db.quotes, sum = (l) => l.reduce((a, q) => a + q.total, 0);
    const won = qs.filter((q) => q.status === 'aprovado');
    return v.dashboard({
      user: db.user, active: true, now, cfg: {}, wa,
      queue: qs.filter((q) => q.status === 'aberto' && q.sent_at && q.next_contact && q.next_contact <= t).sort((a, b) => b.total - a.total),
      recent: [...qs].sort((a, b) => b.id - a.id).slice(0, 8),
      stats: { open_total: sum(qs.filter((q) => q.status === 'aberto' && q.sent_at && q.valid_until >= t)), won: won.length, lost: qs.filter((q) => q.status === 'recusado').length, won_month: sum(won.filter((q) => c.today(new Date(q.decided_at)).startsWith(t.slice(0, 7)))) },
    });
  }

  function render() {
    stale = false;
    const [path, query = ''] = (location.hash.slice(1) || '/').split('?'), now = new Date();
    if (path === '/privacidade') return show(privacy());
    if (path === '/instalar') return show(v.install(db?.user, true));
    if (path === '/' && !db) { document.title = homeTitle; document.body.className = 'site'; document.body.innerHTML = home; return; }
    if (!db) return show(start());
    if (path === '/' || path === '/painel' || path === '/comecar') return show(dashboard());
    if (path === '/conta') return show(account());
    if (path === '/orcamentos') {
      const p = new URLSearchParams(query), st = p.get('status') || '', search = p.get('q') || '', n = Math.max(parseInt(p.get('p'), 10) || 1, 1);
      const rows = db.quotes.filter((q) => (!st || q.status === st) && [q.client, q.title].some((s) => fold(s).includes(fold(search)))).sort((a, b) => b.id - a.id);
      return show(v.list({ user: db.user, rows: rows.slice((n - 1) * 50, n * 50), more: rows.length > n * 50, page: n, st, search, now }));
    }
    if (path === '/orcamentos/novo') return show(v.quoteForm({ user: db.user, valid: c.addDays(c.today(now), 10) }));
    const m = path.match(/^\/orcamentos\/(\d{1,12})(\/editar)?$/), q = m && db.quotes.find((x) => x.id === Number(m[1]));
    if (!q) return show(v.simple('Página não encontrada', 'Confira o endereço ou volte ao início.', db.user));
    if (m[2] && q.status === 'aberto') return show(v.quoteForm({ user: db.user, q }));
    return show(v.quoteDetail({ user: db.user, q, link: link(q), msg: c.message(q, db.user.company, link(q), now), now, active: true, local: true }));
  }

  const company = (form) => {
    const name = c.text(form.get('company'), 'Nome da empresa', 80), phone = c.parsePhone(form.get('phone'));
    if (!phone) throw new c.UserError('WhatsApp inválido. Use DDD + número.');
    return { company: name, phone };
  };

  async function post(path, form) {
    const now = new Date();
    db = read(); // another tab may have changed it
    if (path === '/comecar') {
      try { const user = company(form); db = { user, next: 1, quotes: [] }; save(); navigator.storage?.persist?.().catch(() => {}); return go('/painel'); } catch (e) { if (!(e instanceof c.UserError)) throw e; db = null; return show(start(e.message, (k) => form.get(k))); }
    }
    if (path === '/importar') {
      let d = null;
      try { d = JSON.parse(await form.get('file').text()); } catch {}
      if (!valid(d)) return show(db ? account({ error: 'Este arquivo não é uma cópia do Retoma.' }) : start('Este arquivo não é uma cópia do Retoma.'));
      db = d; save(); return go('/painel');
    }
    if (!db) return go('/');
    if (path === '/conta') {
      try { db.user = company(form); save(); return show(account({ ok: 'Dados salvos.' })); } catch (e) { if (!(e instanceof c.UserError)) throw e; db = read(); return show(account({ error: e.message })); }
    }
    if (path === '/apagar') { localStorage.removeItem(KEY); db = null; return go('/'); }
    const m = path.match(/^\/orcamentos\/(?:novo|(\d{1,12})(?:\/(editar|contato|adiar|decidir|excluir))?)$/);
    if (!m) return go('/painel');
    const q = m[1] && db.quotes.find((x) => x.id === Number(m[1]));
    if (m[1] && !q) return go('/orcamentos');
    if (!q || m[2] === 'editar') {
      try {
        const d = c.parseQuote(form, now);
        const next = { ...(q || { id: db.next, version: 0, status: 'aberto', sent_at: null, views: 0, first_view: null, created_at: now.toISOString() }), client: d.client, client_phone: d.clientPhone, title: d.title, items: d.items, discount: d.discount, total: d.total, notes: d.notes, valid_until: d.valid };
        next.version++; next.contacts = 0; next.last_contact_day = null; next.next_contact = next.sent_at ? c.today(now) : null;
        if (link(next).length > MAX_LINK) throw new c.UserError('O orçamento ficou longo demais para o link. Encurte as observações ou as descrições.');
        if (q) Object.assign(q, next); else { db.quotes.push(next); db.next++; }
        save(); return go(`/orcamentos/${next.id}`);
      } catch (e) {
        if (!(e instanceof c.UserError)) throw e;
        db = read(); return show(v.quoteForm({ user: db.user, q, form, error: e.message }));
      }
    }
    if (m[2] === 'excluir') { db.quotes = db.quotes.filter((x) => x !== q); save(); return go('/orcamentos'); }
    if (q.status === 'aberto') {
      const date = form.get('date'), st = form.get('status');
      if (m[2] === 'contato' && q.last_contact_day !== c.today(now)) { q.contacts++; q.sent_at ||= now.toISOString(); q.next_contact = c.nextContact(q.contacts, now); q.last_contact_day = c.today(now); }
      if (m[2] === 'adiar' && q.sent_at) { if (!date) q.next_contact = null; else if (c.isDate(date) && date >= c.today(now)) q.next_contact = date; }
      if (m[2] === 'decidir' && ['aprovado', 'recusado'].includes(st)) { q.status = st; q.decided_at = now.toISOString(); q.decided_by = 'registrado pela empresa'; q.next_contact = null; }
      save();
    }
    if (m[2] === 'contato') { stale = true; return; } // the WhatsApp link is opening: redraw on the way back
    go(`/orcamentos/${q.id}`);
  }

  document.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, form = new FormData(f), here = (location.hash.slice(1) || '/').split('?')[0];
    if (e.submitter?.name) form.append(e.submitter.name, e.submitter.value);
    if (f.classList.contains('filter')) return go(`/orcamentos?${new URLSearchParams(form)}`);
    post(f.getAttribute('action') || here, form).catch((x) => alert(x instanceof c.UserError ? x.message : 'Algo deu errado. Recarregue a página e tente de novo.'));
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-contact]');
    if (a) post(a.dataset.contact, new FormData()).catch((x) => alert(x.message));
    if (e.target.closest('#export')) {
      const u = URL.createObjectURL(new Blob([JSON.stringify(db)], { type: 'application/json' }));
      const l = Object.assign(document.createElement('a'), { href: u, download: `retoma-${c.today()}.json` });
      l.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000);
    }
  });
  const back = () => { if (stale && document.visibilityState === 'visible') render(); };
  window.addEventListener('focus', back); document.addEventListener('visibilitychange', back);
  window.addEventListener('hashchange', render);
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { db = read(); if (!document.querySelector('.quote-form')) render(); } });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  db = read(); render();
})();
