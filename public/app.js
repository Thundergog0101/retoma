(() => {
  const seen = document.querySelector('[data-seen]');
  if (seen) fetch(seen.dataset.seen, { method: 'POST' }).catch(() => {});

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
})();
