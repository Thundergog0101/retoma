(() => {
  const seen = document.querySelector('[data-seen]');
  if (seen) fetch(seen.dataset.seen, { method: 'POST' }).catch(() => {});

  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.confirm && !confirm(t.dataset.confirm)) return e.preventDefault();
    if (t.dataset.copy) {
      const label = t.textContent;
      try { await navigator.clipboard.writeText(t.dataset.copy); t.textContent = 'Link copiado'; }
      catch { prompt('Copie o link:', t.dataset.copy); }
      setTimeout(() => { t.textContent = label; }, 2000);
    }
  });

  // WhatsApp buttons are real links, so the iPhone app opens straight from the home-screen app.
  document.querySelectorAll('[data-contact]').forEach((a) => a.addEventListener('click', () => {
    const done = fetch(a.dataset.contact, { method: 'POST', body: new URLSearchParams({ js: '1' }), keepalive: true }).catch(() => {});
    const refresh = () => { if (document.visibilityState === 'visible') done.then(() => location.reload()); };
    window.addEventListener('focus', refresh, { once: true });
    document.addEventListener('visibilitychange', refresh);
  }));

  if ('serviceWorker' in navigator && !document.querySelector('.public')) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const install = document.querySelector('#install');
  if (install) window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); install.hidden = false;
    install.onclick = () => { e.prompt(); install.hidden = true; };
  });

  const form = document.querySelector('.quote-form');
  if (!form) return;
  const box = form.querySelector('#items');
  const out = form.querySelector('#total');
  // Mirrors parseDecimal in src/core.js. The server recalculates everything.
  const num = (raw) => {
    let s = raw.replace(/R\$|\s/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return Number(s) || 0;
  };
  const sum = () => {
    let cents = 0;
    box.querySelectorAll('.item').forEach((r) => {
      const [, q, p] = r.querySelectorAll('input');
      cents += Math.round(Math.round(num(q.value) * 1000) * Math.round(num(p.value) * 100) / 1000);
    });
    cents -= Math.round(num(form.elements.discount.value) * 100);
    out.textContent = cents < 0 ? 'Desconto maior que o total' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };
  form.addEventListener('input', sum);
  form.querySelector('#add').addEventListener('click', () => {
    if (box.children.length >= 50) return;
    const row = box.firstElementChild.cloneNode(true);
    const [d, q, p] = row.querySelectorAll('input');
    d.value = ''; q.value = '1'; p.value = '';
    box.append(row); d.focus(); sum();
  });
  box.addEventListener('click', (e) => {
    if (!e.target.closest('.remove')) return;
    const row = e.target.closest('.item');
    if (box.children.length > 1) row.remove();
    else row.querySelectorAll('input').forEach((i, n) => { i.value = n === 1 ? '1' : ''; });
    sum();
  });
  sum();
})();
