const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const c = require('./core');
const v = require('./views');

const { UserError } = c;
const SESSION_DAYS = 30;
const TRIAL_DAYS = 14;
const PUBLIC = path.join(__dirname, '..', 'public');
const STATIC = {
  '/style.css': 'text/css; charset=utf-8', '/app.js': 'text/javascript; charset=utf-8', '/form.js': 'text/javascript; charset=utf-8', '/sw.js': 'text/javascript; charset=utf-8',
  '/manifest.webmanifest': 'application/manifest+json', '/favicon.svg': 'image/svg+xml',
  '/icon-180.png': 'image/png', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/icon-mask-512.png': 'image/png',
};

function createApp(opts = {}) {
  const baseUrl = (opts.baseUrl || 'http://localhost:3000').replace(/\/$/, '');
  const origin = new URL(baseUrl).origin;
  const secure = origin.startsWith('https:');
  const cookieName = secure ? '__Host-sid' : 'sid';
  const db = opts.db || openDb(opts.dbFile || path.join(__dirname, '..', 'data', 'retoma.db'));
  const clock = opts.clock || (() => new Date());
  const cfg = { price: opts.price || '39', payUrl: opts.payUrl || '', support: opts.support || '', pix: opts.pix?.key ? opts.pix : null, baseUrl };
  if (cfg.pix && !(c.parseDecimal(cfg.price, 2) > 0 && cfg.pix.name && cfg.pix.city)) throw new Error('Para receber por Pix, defina PRICE, PIX_KEY, PIX_NAME e PIX_CITY.');
  const DUMMY = c.hashPassword('x'); // equalises timing for unknown e-mails

  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  // Fixed-window limiter, in memory (single process).
  const hits = new Map();
  function limit(key, max, ms) {
    const t = Date.now();
    if (hits.size > 5000) for (const [k, h] of hits) if (h.until < t) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.until < t) hits.set(key, (h = { n: 0, until: t + ms }));
    if (++h.n > max) throw Object.assign(new UserError('Muitas tentativas. Aguarde alguns minutos.'), { status: 429 });
    return () => { h.n--; }; // give the attempt back when it was legitimate
  }
  const ip = (req) => (opts.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

  function readForm(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const parts = [];
      req.on('data', (d) => {
        size += d.length;
        if (size > 100_000) { reject(Object.assign(new UserError('Formulário grande demais.'), { status: 413, close: true })); req.pause(); return; }
        parts.push(d);
      });
      req.on('end', () => resolve(new URLSearchParams(Buffer.concat(parts).toString('utf8'))));
      req.on('error', reject);
    });
  }

  const cookie = (val, age) => `${cookieName}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  function sessionToken(req) {
    const m = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(cookieName + '='));
    return m ? m.slice(cookieName.length + 1) : '';
  }
  function currentUser(req) {
    const t = sessionToken(req);
    if (!t) return null;
    return one('SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.hash = ? AND s.expires_at > ?', c.sha(t), clock().getTime()) || null;
  }
  function startSession(res, accountId) {
    const t = c.newToken();
    run('DELETE FROM sessions WHERE expires_at <= ?', clock().getTime());
    run('INSERT INTO sessions VALUES (?, ?, ?)', c.sha(t), accountId, clock().getTime() + SESSION_DAYS * 864e5);
    res.setHeader('Set-Cookie', cookie(t, SESSION_DAYS * 86400));
  }

  const html = (res, body, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
  const go = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };
  const active = (u) => u.paid_until >= c.today(clock());
  const link = (q) => `${baseUrl}/o/${q.token}`;
  const notFound = (res, u) => html(res, v.simple('Página não encontrada', 'O endereço não existe ou foi removido.', u), 404);

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self' https://wa.me https://api.whatsapp.com; base-uri 'none'; frame-ancestors 'none'");
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

    if (!req.url.startsWith('/') || req.url.startsWith('//')) return html(res, v.simple('Endereço inválido', 'Confira o link e tente de novo.', null), 400);
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    if (!isGet && req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, HEAD, POST' }); return res.end(); }

    if (isGet && Object.hasOwn(STATIC, p)) {
      res.writeHead(200, { 'Content-Type': STATIC[p], 'Cache-Control': p === '/sw.js' ? 'no-cache' : 'public, max-age=300' });
      return res.end(fs.readFileSync(path.join(PUBLIC, p)));
    }
    if (isGet && p === '/saude') { one('SELECT 1'); res.writeHead(200); return res.end('ok'); }

    const user = currentUser(req);
    if (!isGet && req.headers.origin !== origin) return html(res, v.simple('Pedido recusado', 'Recarregue a página e tente de novo.', user), 403);
    const form = isGet ? null : await readForm(req);
    let m;

    // ---------- public ----------
    if (isGet && p === '/') return user ? go(res, '/painel') : html(res, v.landing(cfg));
    if (isGet && p === '/instalar') return html(res, v.install(user));
    if (isGet && p === '/offline') return html(res, v.offline());
    if (isGet && p === '/privacidade') return html(res, v.privacy(cfg, user));
    if (isGet && p === '/termos') return html(res, v.terms(cfg, user));

    if ((m = p.match(/^\/o\/([\w-]{20,60})(\/(visto|aprovar|recusar))?$/))) {
      const q = one('SELECT q.*, a.company, a.phone FROM quotes q JOIN accounts a ON a.id = q.account_id WHERE q.token = ?', m[1]);
      if (!q) return notFound(res, null);
      const expired = c.isExpired(q, clock());
      if (isGet && !m[2]) return html(res, v.publicQuote(q, { expired, owner: user?.id === q.account_id }));
      if (isGet) return go(res, `/o/${q.token}`);
      if (m[3] === 'visto') {
        limit(`seen:${ip(req)}`, 300, 600_000);
        // Called by the page script, so WhatsApp's link preview does not count as a view.
        // Reloads within 30 minutes are the same visit; after an answer it no longer matters.
        const recent = q.last_view && clock() - new Date(q.last_view) < 1_800_000;
        if (user?.id !== q.account_id && q.sent_at && q.status === 'aberto' && !recent) {
          const now = clock().toISOString();
          run('UPDATE quotes SET views = views + 1, first_view = COALESCE(first_view, ?), last_view = ? WHERE id = ?', now, now, q.id);
        }
        res.writeHead(204); return res.end();
      }
      limit(`answer:${ip(req)}`, 60, 600_000);
      const again = (msg, status) => html(res, v.publicQuote(q, { expired, error: msg, owner: false }), status);
      if (user?.id === q.account_id) return again('Você está na sua própria conta. Só o cliente responde por aqui.', 403);
      if (q.status !== 'aberto') return go(res, `/o/${q.token}`);
      if (expired) return again('Este orçamento venceu. Fale com a empresa para atualizar.', 409);
      const approve = m[3] === 'aprovar';
      let name, reason;
      try {
        name = approve ? c.text(form.get('name'), 'Seu nome', 100) : '';
        reason = approve ? '' : c.text(form.get('reason'), 'Motivo', 500, false);
      } catch (e) { if (e instanceof UserError) return again(e.message, 400); throw e; }
      // The version check stops approval of a quote edited after the client opened it.
      const r = run("UPDATE quotes SET status = ?, decided_at = ?, decided_by = ?, reason = ?, next_contact = NULL WHERE id = ? AND status = 'aberto' AND version = ?",
        approve ? 'aprovado' : 'recusado', clock().toISOString(), name, reason, q.id, Number(form.get('version')) || 0);
      if (!r.changes) {
        const fresh = one('SELECT q.*, a.company, a.phone FROM quotes q JOIN accounts a ON a.id = q.account_id WHERE q.id = ?', q.id);
        return html(res, v.publicQuote(fresh, { expired: c.isExpired(fresh, clock()), error: 'O orçamento foi atualizado. Confira os valores e responda de novo.' }), 409);
      }
      return go(res, `/o/${q.token}`);
    }

    // ---------- login ----------
    if (p === '/entrar' || p === '/criar-conta') {
      const signup = p === '/criar-conta';
      if (user) return go(res, '/painel');
      if (isGet) return html(res, v.auth({ signup }));
      const email = String(form.get('email') || '').trim().toLowerCase();
      const pass = String(form.get('password') || '');
      const back = { signup, email, company: form.get('company'), phone: form.get('phone') };
      try {
        if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('E-mail inválido.');
        if (pass.length > 200) throw new UserError('Senha longa demais.');
        if (!signup) {
          const refund = [limit(`login:${ip(req)}`, 30, 900_000), limit(`login:${ip(req)}:${email}`, 8, 900_000)];
          const a = one('SELECT * FROM accounts WHERE email = ?', email);
          const ok = await c.checkPassword(pass, a ? a.pass : await DUMMY);
          // Read again: the password may have changed, or the account gone, while hashing.
          if (!a || !ok || one('SELECT pass FROM accounts WHERE id = ?', a.id)?.pass !== a.pass) throw new UserError('E-mail ou senha incorretos.');
          refund.forEach((f) => f());
          startSession(res, a.id);
          return go(res, '/painel');
        }
        const company = c.text(form.get('company'), 'Nome da empresa', 80);
        const phone = c.parsePhone(form.get('phone'));
        if (!phone) throw new UserError('WhatsApp inválido. Use DDD + número.');
        if (pass.length < 8) throw new UserError('A senha precisa de pelo menos 8 caracteres.');
        if (form.get('terms') !== '1') throw new UserError('É preciso aceitar os termos de uso.');
        limit(`signup:${ip(req)}`, 10, 3_600_000);
        const hash = await c.hashPassword(pass);
        const r = run('INSERT OR IGNORE INTO accounts (email, pass, company, phone, paid_until, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          email, hash, company, phone, c.addDays(c.today(clock()), TRIAL_DAYS), clock().toISOString());
        if (!r.changes) throw new UserError('Este e-mail já tem conta. Entre com a sua senha.');
        startSession(res, Number(r.lastInsertRowid));
        return go(res, '/painel');
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        return html(res, v.auth({ ...back, error: e.message }), e.status || 400);
      }
    }

    // ---------- signed in ----------
    if (!user) return /^\/(painel|orcamentos|conta|sair)(\/|$)/.test(p) ? go(res, '/entrar') : notFound(res, null);

    if (!isGet && p === '/sair') {
      run('DELETE FROM sessions WHERE hash = ?', c.sha(sessionToken(req)));
      res.setHeader('Set-Cookie', cookie('', 0));
      return go(res, '/');
    }

    if (isGet && p === '/painel') {
      const t = c.today(clock());
      const month = t.slice(0, 7);
      const queue = all("SELECT * FROM quotes WHERE account_id = ? AND status = 'aberto' AND sent_at IS NOT NULL AND next_contact <= ? ORDER BY (first_view IS NOT NULL) DESC, total DESC LIMIT 100", user.id, t);
      const s = one(`SELECT
          COALESCE(SUM(CASE WHEN status = 'aberto' AND sent_at IS NOT NULL AND valid_until >= ? THEN total END), 0) AS open_total,
          COUNT(CASE WHEN status = 'aprovado' THEN 1 END) AS won,
          COUNT(CASE WHEN status = 'recusado' THEN 1 END) AS lost
        FROM quotes WHERE account_id = ?`, t, user.id);
      // decided_at is UTC; convert to the business day before grouping by month
      const won = all("SELECT total, decided_at FROM quotes WHERE account_id = ? AND status = 'aprovado'", user.id)
        .filter((q) => c.today(new Date(q.decided_at)).startsWith(month)).reduce((a, q) => a + q.total, 0);
      const recent = all('SELECT * FROM quotes WHERE account_id = ? ORDER BY id DESC LIMIT 8', user.id);
      return html(res, v.dashboard({ user, queue, recent, stats: { ...s, won_month: won }, active: active(user), now: clock(), cfg, wa: (q) => c.waLink(q.client_phone, c.message(q, user.company, link(q), clock())) }));
    }

    if (p === '/orcamentos' && isGet) {
      const st = url.searchParams.get('status') || '';
      const search = (url.searchParams.get('q') || '').slice(0, 100);
      const page = Math.min(Math.max(parseInt(url.searchParams.get('p'), 10) || 1, 1), 10_000);
      const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      const where = "account_id = ? AND (? = '' OR status = ?) AND (norm(client) LIKE norm(?) ESCAPE '\\' OR norm(title) LIKE norm(?) ESCAPE '\\')";
      const rows = all(`SELECT * FROM quotes WHERE ${where} ORDER BY id DESC LIMIT 51 OFFSET ?`, user.id, st, st, like, like, (page - 1) * 50);
      return html(res, v.list({ user, rows: rows.slice(0, 50), more: rows.length > 50, page, st, search, now: clock() }));
    }

    if (p === '/orcamentos/novo') {
      if (!active(user)) return go(res, '/conta');
      if (isGet) return html(res, v.quoteForm({ user, valid: c.addDays(c.today(clock()), 10) }));
      try {
        const d = c.parseQuote(form, clock());
        const r = run('INSERT INTO quotes (account_id, token, client, client_phone, title, items, discount, total, notes, valid_until, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          user.id, c.newToken(18), d.client, d.clientPhone, d.title, d.items, d.discount, d.total, d.notes, d.valid, clock().toISOString());
        return go(res, `/orcamentos/${r.lastInsertRowid}`);
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        return html(res, v.quoteForm({ user, form, error: e.message }), 400);
      }
    }

    if ((m = p.match(/^\/orcamentos\/(\d{1,12})(?:\/(editar|contato|adiar|decidir|excluir))?$/))) {
      const q = one('SELECT * FROM quotes WHERE id = ? AND account_id = ?', Number(m[1]), user.id);
      if (!q) return notFound(res, user);
      const here = `/orcamentos/${q.id}`;
      const act = m[2];
      if (isGet && !act) return html(res, v.quoteDetail({ user, q, link: link(q), msg: c.message(q, user.company, link(q), clock()), now: clock(), active: active(user) }));
      if (act === 'editar') {
        if (q.status !== 'aberto') return go(res, here);
        if (!active(user)) return go(res, '/conta');
        if (isGet) return html(res, v.quoteForm({ user, q }));
        try {
          const d = c.parseQuote(form, clock());
          // A changed quote has to be sent and seen again: restart views and cadence, and queue it for today.
          run("UPDATE quotes SET client=?, client_phone=?, title=?, items=?, discount=?, total=?, notes=?, valid_until=?, version=version+1, views=0, first_view=NULL, last_view=NULL, contacts=0, last_contact_day=NULL, next_contact=CASE WHEN sent_at IS NULL THEN NULL ELSE ? END WHERE id=? AND account_id=? AND status='aberto'",
            d.client, d.clientPhone, d.title, d.items, d.discount, d.total, d.notes, d.valid, c.today(clock()), q.id, user.id);
          return go(res, here);
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          return html(res, v.quoteForm({ user, q, form, error: e.message }), 400);
        }
      }
      if (isGet) return go(res, here);
      if (act === 'contato') {
        if (q.status !== 'aberto') return go(res, here);
        if (!active(user)) return go(res, '/conta');
        if (!q.sent_at && c.isExpired(q, clock())) return go(res, here); // never sent and already expired: fix the date first
        const msg = c.message(q, user.company, link(q), clock());
        // Two clicks on the same day count as one contact.
        const already = q.last_contact_day === c.today(clock());
        if (!already) {
          const n = q.contacts + 1;
          run('UPDATE quotes SET sent_at = COALESCE(sent_at, ?), contacts = ?, next_contact = ?, last_contact_day = ? WHERE id = ? AND account_id = ?',
            clock().toISOString(), n, c.nextContact(n, clock()), c.today(clock()), q.id, user.id);
        }
        // The button is a plain WhatsApp link; the page script only registers the contact here.
        if (form.get('js') === '1') { res.writeHead(204); return res.end(); }
        return go(res, c.waLink(q.client_phone, msg));
      }
      if (act === 'adiar') {
        const d = String(form.get('date') || '');
        if (d === '') run("UPDATE quotes SET next_contact = NULL WHERE id = ? AND status = 'aberto'", q.id);
        else if (c.isDate(d) && d >= c.today(clock())) run("UPDATE quotes SET next_contact = ? WHERE id = ? AND status = 'aberto' AND sent_at IS NOT NULL", d, q.id);
        return go(res, here);
      }
      if (act === 'decidir') {
        const st = form.get('status');
        if (st === 'aprovado' || st === 'recusado') run("UPDATE quotes SET status = ?, decided_at = ?, decided_by = 'registrado pela empresa', next_contact = NULL WHERE id = ? AND status = 'aberto'", st, clock().toISOString(), q.id);
        return go(res, here);
      }
      if (act === 'excluir') { run('DELETE FROM quotes WHERE id = ? AND account_id = ?', q.id, user.id); return go(res, '/orcamentos'); }
    }

    if (isGet && p === '/conta') return html(res, v.account({ user, active: active(user), cfg }));
    if (isGet && p === '/conta/exportar') {
      const rows = all('SELECT * FROM quotes WHERE account_id = ? ORDER BY id', user.id).map((q) => ({ ...q, items: JSON.parse(q.items) }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="retoma-dados.json"', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ empresa: user.company, email: user.email, whatsapp: user.phone, orcamentos: rows }, null, 2));
    }
    if (!isGet && (p === '/conta' || p === '/conta/senha' || p === '/conta/excluir')) {
      try {
        if (p === '/conta') {
          const company = c.text(form.get('company'), 'Nome da empresa', 80);
          const phone = c.parsePhone(form.get('phone'));
          if (!phone) throw new UserError('WhatsApp inválido. Use DDD + número.');
          run('UPDATE accounts SET company = ?, phone = ? WHERE id = ?', company, phone, user.id);
          return html(res, v.account({ user: { ...user, company, phone }, active: active(user), cfg, ok: 'Dados salvos.' }));
        }
        limit(`pw:${user.id}`, 8, 900_000);
        const cur = String(form.get('current') || '');
        if (cur.length > 200 || !(await c.checkPassword(cur, user.pass))) throw new UserError('Senha atual incorreta.');
        if (p === '/conta/excluir') {
          run('DELETE FROM accounts WHERE id = ?', user.id);
          res.setHeader('Set-Cookie', cookie('', 0));
          return go(res, '/');
        }
        const next = String(form.get('password') || '');
        if (next.length < 8 || next.length > 200) throw new UserError('A senha nova precisa ter de 8 a 200 caracteres.');
        const hash = await c.hashPassword(next);
        // Only if nothing changed meanwhile (another password change, account deleted).
        if (!run('UPDATE accounts SET pass = ? WHERE id = ? AND pass = ?', hash, user.id, user.pass).changes) return go(res, '/entrar');
        run('DELETE FROM sessions WHERE account_id = ?', user.id); // sign out other devices
        startSession(res, user.id);
        return html(res, v.account({ user, active: active(user), cfg, ok: 'Senha trocada. Os outros aparelhos foram desconectados.' }));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        return html(res, v.account({ user, active: active(user), cfg, error: e.message }), e.status || 400);
      }
    }
    return notFound(res, user);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent || (req.destroyed && !req.complete)) return res.destroy(); // client gave up
      if (e.close) res.setHeader('Connection', 'close');
      if (e instanceof UserError) return html(res, v.simple('Não deu certo', e.message, null), e.status || 400);
      console.error(new Date().toISOString(), req.method, req.url.split('?')[0], e);
      html(res, v.simple('Erro no servidor', 'Tente de novo em instantes.', null), 500);
    });
  });
  server.requestTimeout = 30_000;
  return { server, db };
}

module.exports = { createApp };

if (require.main === module) {
  const e = process.env;
  const port = Number(e.PORT) || 3000;
  if (e.NODE_ENV === 'production' && !/^https:\/\//.test(e.BASE_URL || '')) { console.error('Defina BASE_URL com https:// em produção.'); process.exit(1); }
  if (e.NODE_ENV === 'production' && !/^55\d{10,11}$/.test(e.SUPPORT_WHATSAPP || '')) { console.error('Defina SUPPORT_WHATSAPP (55 + DDD + número): os termos prometem um canal de atendimento.'); process.exit(1); }
  const { server, db } = createApp({ baseUrl: e.BASE_URL || `http://localhost:${port}`, dbFile: e.DB_FILE, trustProxy: e.TRUST_PROXY === '1', price: e.PRICE, payUrl: e.PAY_URL, support: e.SUPPORT_WHATSAPP, pix: { key: e.PIX_KEY, name: e.PIX_NAME, city: e.PIX_CITY } });
  server.listen(port, e.HOST || '127.0.0.1', () => console.log(`Retoma em http://localhost:${port}`));
  const stop = () => { server.close(() => { db.close(); process.exit(0); }); server.closeIdleConnections(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
