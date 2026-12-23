// Gerado por paginas.js a partir de src/. Não edite.
window.Retoma = (() => {
const mods = { 'node:crypto': {}, 'node:util': { promisify: (f) => f } }, require = (n) => mods[n];
mods['./core'] = ((module) => {
// Business rules: money, dates, validation, follow-up cadence. No I/O here.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

class UserError extends Error {}

const MAX_CENTS = 1_000_000_000; // R$ 10 milhões

const today = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T12:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

const brDate = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Accepts "1.234,56", "1234,56", "1234.56", "R$ 90". Returns null when ambiguous or invalid.
function parseDecimal(raw, places) {
  let s = String(raw ?? '').replace(/R\$|\s/g, '');
  if (s === '') return null;
  if (s.includes(',')) {
    if (!/^(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(s)) return null;
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, ''); // Brazilian thousands: 1.500
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [int, dec = ''] = s.split('.');
  if (dec.length > places || int.length > 12) return null;
  return Number(int + dec.padEnd(places, '0'));
}

function parsePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (!/^[1-9][1-9]\d{8,9}$/.test(d)) return null;
  return d;
}

function text(raw, label, max, required = true) {
  const s = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (required && !s) throw new UserError(`Preencha: ${label}.`);
  if (s.length > max) throw new UserError(`${label}: máximo de ${max} caracteres.`);
  return s;
}

function parseQuote(form, now) {
  const get = (k) => form.get(k);
  const client = text(get('client'), 'Nome do cliente', 100);
  const clientPhone = parsePhone(get('client_phone'));
  if (!clientPhone) throw new UserError('WhatsApp do cliente inválido. Use DDD + número.');
  const title = text(get('title'), 'Serviço', 120);
  const notes = text(get('notes'), 'Observações', 2000, false);
  const valid = String(get('valid_until') ?? '');
  if (!isDate(valid)) throw new UserError('Data de validade inválida.');
  if (valid < today(now)) throw new UserError('A validade não pode ser no passado.');
  if (valid > addDays(today(now), 365)) throw new UserError('A validade pode ser de até 1 ano.');

  const descs = form.getAll('item_desc'), qtys = form.getAll('item_qty'), prices = form.getAll('item_price');
  if (descs.length > 50) throw new UserError('Máximo de 50 itens.');
  const items = [];
  descs.forEach((d, i) => {
    if (!String(d).trim() && !String(prices[i] ?? '').trim()) return; // blank row
    const desc = text(d, `Descrição do item ${i + 1}`, 200);
    // "1.500" could mean 1500 or 1,5: a wrong guess is a 1000x mistake, so ask.
    if (/^\s*[1-9]\d{0,2}(\.\d{3})+\s*$/.test(qtys[i] ?? '')) throw new UserError(`Quantidade "${qtys[i].trim()}" no item "${desc}" pode ser lida de dois jeitos. Escreva sem ponto: 1500 ou 1,5.`);
    const qty = parseDecimal(qtys[i], 3); // thousandths
    const price = parseDecimal(prices[i], 2); // cents
    if (!qty) throw new UserError(`Quantidade inválida no item "${desc}".`);
    if (price === null) throw new UserError(`Preço inválido no item "${desc}". Exemplo: 1.250,00`);
    const total = Math.round((qty * price) / 1000);
    if (total > MAX_CENTS) throw new UserError(`Valor alto demais no item "${desc}".`);
    items.push({ desc, qty, price, total });
  });
  if (!items.length) throw new UserError('Adicione pelo menos um item.');
  const sub = items.reduce((a, i) => a + i.total, 0);
  const discRaw = String(get('discount') ?? '').trim();
  const discount = discRaw ? parseDecimal(discRaw, 2) : 0;
  if (discount === null) throw new UserError('Desconto inválido. Exemplo: 100,00');
  if (discount > sub) throw new UserError('O desconto é maior que o total.');
  const total = sub - discount;
  if (total === 0) throw new UserError('O total não pode ser zero.');
  if (total > MAX_CENTS) throw new UserError('Valor total alto demais.');
  return { client, clientPhone, title, notes, valid, items: JSON.stringify(items), discount, total };
}

// Days until the next contact, by number of messages already sent. After that, stop insisting.
const CADENCE = { 1: 2, 2: 3, 3: 5 };
const nextContact = (contacts, now) => (CADENCE[contacts] ? addDays(today(now), CADENCE[contacts]) : null);

const isExpired = (q, now) => q.status === 'aberto' && q.valid_until < today(now);

function message(q, company, link, now) {
  const first = q.client.split(/\s+/)[0];
  // A second click on the same day repeats that day's message.
  const sent = q.last_contact_day === today(now) ? q.contacts - 1 : q.contacts;
  if (sent <= 0 && !isExpired(q, now)) return `Oi, ${first}! Aqui é da ${company}. Segue o orçamento de ${q.title}: ${link}\nDá para ver os itens e aprovar por ali. Vale até ${brDate(q.valid_until)}.`;
  if (isExpired(q, now)) return `Oi, ${first}! Aqui é da ${company}. O orçamento de ${q.title} venceu em ${brDate(q.valid_until)}. Ainda tem interesse? Se sim, eu atualizo para você.`;
  if (sent >= 3) return `Oi, ${first}! Aqui é da ${company}. Vou encerrar o orçamento de ${q.title} por aqui para não te incomodar. Se ainda quiser fazer, é só me responder: ${link}`;
  if (!q.first_view) return `Oi, ${first}! Aqui é da ${company}. Conseguiu abrir o orçamento de ${q.title}? Deixo o link de novo: ${link}`;
  return `Oi, ${first}! Aqui é da ${company}. Ficou alguma dúvida no orçamento de ${q.title}? Se quiser ajustar algo, me fala por aqui: ${link}`;
}

const waLink = (phone, msg) => `https://wa.me/55${phone}?text=${encodeURIComponent(msg)}`;

async function hashPassword(p) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(p, salt, 64)).toString('hex')}`;
}
async function checkPassword(p, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(p, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Static Pix "copia e cola" (BR Code, Banco Central): id + length + value, closed by a CRC16.
function pixCode({ key, name, city, cents, txid = '***' }) {
  const plain = (s, max) => String(s).normalize('NFD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max).trim();
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const body = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', key)) + f('52', '0000') + f('53', '986')
    + (cents ? f('54', (cents / 100).toFixed(2)) : '') + f('58', 'BR') + f('59', plain(name, 25)) + f('60', plain(city, 15)) + f('62', f('05', txid)) + '6304';
  let crc = 0xffff;
  for (const ch of Buffer.from(body)) { crc ^= ch << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff; }
  return body + crc.toString(16).toUpperCase().padStart(4, '0');
}

module.exports = { pixCode, UserError, today, addDays, isDate, brDate, money, parseDecimal, parsePhone, text, parseQuote, nextContact, isExpired, message, waLink, hashPassword, checkPassword, newToken, sha };

return module.exports; })({});
mods['./views'] = ((module) => {
const c = require('./core');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const { money, brDate } = c;
const phoneFmt = (p) => (p ? `(${p.slice(0, 2)}) ${p.slice(2, -4)}-${p.slice(-4)}` : '');
const dec = (n, places) => (n / 10 ** places).toLocaleString('pt-BR', { minimumFractionDigits: places === 2 ? 2 : 0, maximumFractionDigits: places, useGrouping: false });
const when = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const err = (m) => (m ? `<p class="alert" role="alert">${esc(m)}</p>` : '');

function page(title, body, { user = null, cls = '', bare = false, desc = '' } = {}) {
  const nav = bare ? '' : user
    ? `<header class="top"><a class="logo" href="/painel">Retoma</a><nav><a href="/painel">Painel</a><a href="/orcamentos">Orçamentos</a><a href="/conta">Conta</a><form method="post" action="/sair"><button class="link">Sair</button></form></nav></header>`
    : `<header class="top"><a class="logo" href="/">Retoma</a><nav><a href="/entrar">Entrar</a><a class="btn small" href="/criar-conta">Testar grátis</a></nav></header>`;
  const foot = bare ? '' : '<footer class="foot"><a href="/termos">Termos</a><a href="/privacidade">Privacidade</a></footer>';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(title)}</title>${desc ? `<meta name="description" content="${esc(desc)}">` : '<meta name="robots" content="noindex">'}<link rel="icon" href="/favicon.svg"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#ffffff"><meta name="apple-mobile-web-app-title" content="Retoma"><link rel="stylesheet" href="/style.css"><script src="/form.js" defer></script><script src="/app.js" defer></script></head><body class="${cls}">${nav}<main>${body}</main>${foot}</body></html>`;
}

const simple = (title, text, user) => page(title, `<section class="narrow"><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a class="btn" href="/">Voltar ao início</a></p></section>`, { user });

function status(q, now) {
  if (q.status === 'aprovado') return ['Aprovado', 'ok'];
  if (q.status === 'recusado') return ['Recusado', 'no'];
  if (c.isExpired(q, now)) return ['Vencido', 'no'];
  if (!q.contacts) return [q.sent_at ? 'Reenviar' : 'Não enviado', ''];
  return q.first_view ? ['Cliente abriu', 'hot'] : ['Enviado', ''];
}
const tag = (q, now) => { const [t, k] = status(q, now); return `<span class="tag ${k}">${t}</span>`; };

const waButton = (q, href, label) => `<a class="btn wa" href="${esc(href)}" target="_blank" rel="noopener" data-contact="/orcamentos/${q.id}/contato">${label}</a>`;

const wa = (cfg, text) => `https://wa.me/${cfg.support}?text=${encodeURIComponent(text)}`;

function landing(cfg) {
  return page('Retoma: recupere orçamentos parados', `
  <section class="hero"><div><h1>O cliente pediu orçamento e sumiu?</h1>
  <p class="lead">O Retoma mostra quem abriu o seu orçamento e quem você precisa chamar hoje. A mensagem do WhatsApp já vem pronta.</p>
  <p><a class="btn big" href="/criar-conta">Testar 14 dias grátis</a></p><p class="muted">Sem cartão de crédito.</p>${cfg.support ? `<p><a href="${esc(wa(cfg, 'Oi! Vi o site do Retoma e quero saber mais.'))}" target="_blank" rel="noopener">Tirar dúvidas no WhatsApp</a></p>` : ''}</div>
  <div class="demo" aria-label="Exemplo da fila do dia"><p class="demo-title">Chamar hoje <span class="muted">(exemplo)</span></p>
    <div class="row"><div><strong>Cliente A</strong><span>Instalação de 3 splits</span></div><div><strong>R$ 4.850,00</strong><span class="tag hot">Cliente abriu</span></div></div>
    <div class="row"><div><strong>Cliente B</strong><span>Box e espelho</span></div><div><strong>R$ 2.190,00</strong><span class="tag">Enviado</span></div></div>
    <div class="row"><div><strong>Cliente C</strong><span>Armário planejado</span></div><div><strong>R$ 11.400,00</strong><span class="tag hot">Cliente abriu</span></div></div></div></section>
  <section class="steps"><h2>Como funciona</h2><ol>
    <li><h3>Monte o orçamento</h3><p>Itens, desconto e validade. O total sai calculado.</p></li>
    <li><h3>Mande o link</h3><p>O cliente abre no celular, sem baixar nada, e aprova ali mesmo.</p></li>
    <li><h3>Chame na hora certa</h3><p>Se ele não responder, o nome volta para a sua fila em 2, 3 e 5 dias.</p></li></ol></section>
  <section class="who"><h2>Para quem vende serviço com orçamento</h2><p>Climatização, vidraçaria, marcenaria, energia solar, reformas e manutenção.</p></section>
  <section class="price"><div><h2>Um plano, tudo incluído</h2><p class="big-price">R$ ${esc(cfg.price)}<span>/mês</span></p>
    <ul><li>Orçamentos sem limite</li><li>Aprovação pelo link</li><li>Veja no painel quem abriu</li><li>Funciona como app no celular</li><li>Fila diária de quem chamar</li><li>Seus dados exportáveis a qualquer momento</li></ul>
    <a class="btn big" href="/criar-conta">Começar o teste</a></div>
    <div class="faq"><h3>Ele manda mensagem sozinho?</h3><p>Não. Ele abre o seu WhatsApp com o texto pronto e você aperta enviar. Assim a conversa continua sua.</p>
    <h3>Emite nota fiscal?</h3><p>Não. O Retoma cuida do orçamento até o cliente responder.</p>
    <h3>E se eu não assinar depois do teste?</h3><p>Você continua vendo e exportando seus orçamentos. Para criar, editar ou chamar clientes, é preciso assinar.</p></div></section>`,
  { cls: 'site', desc: 'Orçamento por link com aprovação do cliente e fila diária de quem chamar no WhatsApp.' });
}

function auth({ signup, email = '', company = '', phone = '', error }) {
  return page(signup ? 'Criar conta' : 'Entrar', `<section class="narrow"><h1>${signup ? 'Teste 14 dias grátis' : 'Entrar'}</h1>${err(error)}
  <form method="post" class="stack">
  ${signup ? `<label>Nome da empresa<input name="company" required maxlength="80" autocomplete="organization" value="${esc(company)}"></label><label>WhatsApp da empresa<input name="phone" required inputmode="tel" autocomplete="tel-national" placeholder="(11) 91234-5678" value="${esc(phone)}"></label>` : ''}
  <label>E-mail<input name="email" type="email" required maxlength="200" autocomplete="email" value="${esc(email)}"></label>
  <label>Senha<input name="password" type="password" required ${signup ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"'} maxlength="200">${signup ? '<small>Pelo menos 8 caracteres.</small>' : ''}</label>
  ${signup ? '<label class="check"><input type="checkbox" name="terms" value="1" required><span>Aceito os <a href="/termos" target="_blank">termos</a> e li a <a href="/privacidade" target="_blank">privacidade</a>.</span></label>' : ''}
  <button class="btn big">${signup ? 'Criar conta' : 'Entrar'}</button></form>
  <p>${signup ? 'Já tem conta? <a href="/entrar">Entrar</a>' : 'Ainda não tem conta? <a href="/criar-conta">Testar grátis</a>'}</p></section>`);
}

const quoteRow = (q, now, extra = '') => `<li class="row"><div><a href="/orcamentos/${q.id}"><strong>${esc(q.client)}</strong></a><span>${esc(q.title)}</span></div><div><strong>${money(q.total)}</strong>${tag(q, now)}</div>${extra}</li>`;

function dashboard({ user, queue, recent, stats, active, now, cfg, wa }) {
  const decided = stats.won + stats.lost;
  return page('Painel', `
  ${active ? '' : `<p class="alert">Seu acesso terminou em ${brDate(user.paid_until)}. Seus dados continuam aqui. <a href="/conta">Assinar por R$ ${esc(cfg.price)}/mês</a></p>`}
  <div class="head"><h1>${esc(user.company)}</h1><a class="btn" href="/orcamentos/novo">Novo orçamento</a></div>
  <dl class="stats"><div><dt>Esperando resposta</dt><dd>${money(stats.open_total)}</dd></div><div><dt>Aprovado no mês</dt><dd>${money(stats.won_month)}</dd></div><div><dt>Taxa de aprovação</dt><dd>${decided ? Math.round((100 * stats.won) / decided) + '%' : 'Sem respostas'}</dd></div></dl>
  <section><h2>Chamar hoje${queue.length ? ` (${queue.length})` : ''}</h2>
  ${queue.length ? `<ul class="rows">${queue.map((q) => quoteRow(q, now, active ? waButton(q, wa(q), 'Chamar') : '')).join('')}</ul>` : '<p class="empty">Ninguém para chamar hoje. Quem não responder volta para cá na data certa.</p>'}</section>
  <section><h2>Últimos orçamentos</h2>${recent.length ? `<ul class="rows">${recent.map((q) => quoteRow(q, now)).join('')}</ul>` : '<p class="empty">Você ainda não criou nenhum. <a href="/orcamentos/novo">Criar o primeiro</a></p>'}</section>`, { user });
}

function list({ user, rows, more, page: n, st, search, now }) {
  const qs = (p) => `?${new URLSearchParams({ status: st, q: search, p })}`;
  const opt = (val, l) => `<option value="${val}"${st === val ? ' selected' : ''}>${l}</option>`;
  return page('Orçamentos', `<div class="head"><h1>Orçamentos</h1><a class="btn" href="/orcamentos/novo">Novo orçamento</a></div>
  <form class="filter"><input name="q" aria-label="Buscar" placeholder="Cliente ou serviço" value="${esc(search)}"><select name="status" aria-label="Situação">${opt('', 'Todos')}${opt('aberto', 'Em aberto')}${opt('aprovado', 'Aprovados')}${opt('recusado', 'Recusados')}</select><button class="btn ghost">Buscar</button></form>
  ${rows.length ? `<ul class="rows">${rows.map((q) => quoteRow(q, now)).join('')}</ul>` : '<p class="empty">Nenhum orçamento encontrado.</p>'}
  <p class="pager">${n > 1 ? `<a href="${esc(qs(n - 1))}">Anteriores</a>` : ''} ${more ? `<a href="${esc(qs(n + 1))}">Próximos</a>` : ''}</p>`, { user });
}

function quoteForm({ user, q, form, valid, error }) {
  let val, items;
  if (form) {
    val = (k) => form.get(k);
    const p = form.getAll('item_price'), k = form.getAll('item_qty');
    items = form.getAll('item_desc').slice(0, 50).map((d, i) => ({ desc: d, qty: k[i], price: p[i] }));
  } else if (q) {
    const m = { ...q, discount: q.discount ? dec(q.discount, 2) : '' };
    val = (k) => m[k];
    items = JSON.parse(q.items).map((i) => ({ desc: i.desc, qty: dec(i.qty, 3), price: dec(i.price, 2) }));
  } else { val = (k) => (k === 'valid_until' ? valid : ''); items = []; }
  if (!items.length) items = [{ desc: '', qty: '1', price: '' }];
  const row = (i) => `<div class="item"><label>Descrição<input name="item_desc" maxlength="200" value="${esc(i.desc)}"></label><label>Qtd.<input name="item_qty" inputmode="decimal" value="${esc(i.qty)}"></label><label>Preço unitário<input name="item_price" inputmode="decimal" placeholder="0,00" value="${esc(i.price)}"></label><button type="button" class="link remove" aria-label="Remover item">Remover</button></div>`;
  return page(q ? 'Editar orçamento' : 'Novo orçamento', `<h1>${q ? 'Editar orçamento' : 'Novo orçamento'}</h1>${err(error)}
  <form method="post" class="stack quote-form">
  <div class="two"><label>Nome do cliente<input name="client" required maxlength="100" value="${esc(val('client'))}"></label><label>WhatsApp do cliente<input name="client_phone" required inputmode="tel" placeholder="(11) 91234-5678" value="${esc(val('client_phone'))}"></label></div>
  <label>Serviço<input name="title" required maxlength="120" placeholder="Instalação de ar-condicionado" value="${esc(val('title'))}"></label>
  <fieldset><legend>Itens</legend><div id="items">${items.map(row).join('')}</div><button type="button" class="btn ghost" id="add">Adicionar item</button></fieldset>
  <div class="two"><label>Desconto em R$<input name="discount" inputmode="decimal" placeholder="0,00" value="${esc(val('discount'))}"></label><label>Válido até<input name="valid_until" type="date" required value="${esc(val('valid_until'))}"></label></div>
  <label>Observações<textarea name="notes" rows="4" maxlength="2000" placeholder="Prazo, garantia, forma de pagamento">${esc(val('notes'))}</textarea></label>
  <p class="total">Total <output id="total" aria-live="polite"></output></p>
  <button class="btn big">Salvar orçamento</button></form>`, { user });
}

const itemsTable = (q) => {
  const items = JSON.parse(q.items);
  return `<table><thead><tr><th>Item</th><th class="n">Qtd.</th><th class="n">Unitário</th><th class="n">Total</th></tr></thead><tbody>${items.map((i) => `<tr><td>${esc(i.desc)}</td><td class="n">${dec(i.qty, 3)}</td><td class="n">${money(i.price)}</td><td class="n">${money(i.total)}</td></tr>`).join('')}</tbody></table>
  ${q.discount ? `<p class="sum">Desconto <span>${money(-q.discount)}</span></p>` : ''}<p class="sum strong">Total <span>${money(q.total)}</span></p>`;
};

// `local`: the free version has no server, so it cannot know who opened the link.
function quoteDetail({ user, q, link, msg, now, active, local = false }) {
  const open = q.status === 'aberto';
  const lateFirst = !q.sent_at && c.isExpired(q, now);
  const send = !active ? `<p class="alert">Seu acesso terminou em ${brDate(user.paid_until)}. Para editar ou chamar o cliente, <a href="/conta">assine o plano</a>.</p>`
    : lateFirst ? `<p class="alert">Este orçamento venceu antes de ser enviado. <a href="/orcamentos/${q.id}/editar">Mude a validade</a> para enviar.</p>`
    : `<section class="card"><h2>${q.contacts ? 'Próxima mensagem' : 'Enviar ao cliente'}</h2><p class="msg">${esc(msg)}</p><div class="actions">${waButton(q, c.waLink(q.client_phone, msg), q.contacts ? 'Chamar no WhatsApp' : 'Enviar no WhatsApp')}<button class="btn ghost" data-copy="${esc(link)}">Copiar link</button></div><p class="muted">${local ? 'Só conta como enviado quando você usa o botão do WhatsApp. A resposta do cliente chega no seu WhatsApp: depois marque aqui.' : 'Só conta como enviado, e só mostra quem abriu, quando você usa o botão do WhatsApp.'}</p></section>`;
  return page(q.client, `<div class="head"><div><h1>${esc(q.client)}</h1><p class="muted">${esc(q.title)} · ${phoneFmt(q.client_phone)}</p></div>${tag(q, now)}</div>
  ${open ? send : ''}
  <section class="card">${itemsTable(q)}${q.notes ? `<p class="notes">${esc(q.notes)}</p>` : ''}</section>
  <dl class="facts"><div><dt>Válido até</dt><dd>${brDate(q.valid_until)}</dd></div><div><dt>Mensagens</dt><dd>${q.contacts}</dd></div>${local ? '' : `<div><dt>Cliente abriu</dt><dd>${q.views ? `${q.views}x, última ${when(q.last_view)}` : 'Ainda não'}</dd></div>`}
  ${open ? `<div><dt>Chamar em</dt><dd>${q.next_contact ? brDate(q.next_contact) : 'Sem data'}</dd></div>` : `<div><dt>Resposta</dt><dd>${when(q.decided_at)}${q.decided_by ? `, ${esc(q.decided_by)}` : ''}</dd></div>`}</dl>
  ${q.reason ? `<p><strong>Motivo:</strong> ${esc(q.reason)}</p>` : ''}
  ${open ? `<section class="manage">${q.sent_at ? `<form method="post" action="/orcamentos/${q.id}/adiar" class="inline"><label>Mudar data de contato<input type="date" name="date" min="${c.today(now)}" value="${esc(q.next_contact)}"></label><button class="btn ghost">Salvar</button></form>` : ''}
  <div class="actions">${active ? `<a class="btn ghost" href="/orcamentos/${q.id}/editar">Editar</a>` : ''}
  <form method="post" action="/orcamentos/${q.id}/decidir"><button class="btn ghost" name="status" value="aprovado" data-confirm="Marcar como aprovado?">Marcar aprovado</button></form>
  <form method="post" action="/orcamentos/${q.id}/decidir"><button class="btn ghost" name="status" value="recusado" data-confirm="Marcar como recusado?">Marcar recusado</button></form></div></section>` : ''}
  <form method="post" action="/orcamentos/${q.id}/excluir"><button class="link danger" data-confirm="Excluir este orçamento? Não dá para desfazer.">Excluir orçamento</button></form>`, { user });
}

function publicQuote(q, { expired, error, owner }) {
  let action = '';
  if (q.status === 'aprovado') action = `<div class="done ok"><h2>Orçamento aprovado</h2><p>Registrado em ${when(q.decided_at)}. A ${esc(q.company)} vai combinar os próximos passos com você.</p></div>`;
  else if (q.status === 'recusado') action = '<div class="done"><h2>Orçamento recusado</h2><p>Obrigado por responder. Se mudar de ideia, é só chamar a empresa.</p></div>';
  else if (expired) action = `<div class="done"><h2>Este orçamento venceu em ${brDate(q.valid_until)}</h2><p>Peça à empresa um valor atualizado.</p></div>`;
  else if (owner) action = '<p class="alert">Você está vendo como o cliente vê. Os botões de resposta aparecem só para ele.</p>';
  else action = `<form method="post" action="/o/${q.token}/aprovar" class="stack card"><input type="hidden" name="version" value="${q.version}"><label>Seu nome<input name="name" required maxlength="100" autocomplete="name"></label><button class="btn big">Aprovar por ${money(q.total)}</button><small>Seu nome, a data e a hora ficam registrados para a empresa.</small></form>
  <details><summary>Não quero seguir</summary><form method="post" action="/o/${q.token}/recusar" class="stack"><input type="hidden" name="version" value="${q.version}"><label>Motivo (opcional)<textarea name="reason" rows="3" maxlength="500"></textarea></label><button class="btn ghost">Recusar orçamento</button></form></details>`;
  return page(`Orçamento de ${q.company}`, `<article class="paper" data-seen="/o/${q.token}/visto"><header><p class="company">${esc(q.company)}</p><h1>${esc(q.title)}</h1><p class="muted">Para ${esc(q.client)} · válido até ${brDate(q.valid_until)}</p></header>${err(error)}
  ${itemsTable(q)}${q.notes ? `<p class="notes">${esc(q.notes)}</p>` : ''}${action}
  <p><a href="https://wa.me/55${q.phone}" rel="noopener">Falar com a empresa: ${phoneFmt(q.phone)}</a></p></article><p class="by">Feito com Retoma · <a href="/privacidade">Privacidade</a></p>`, { bare: true, cls: 'public' });
}

function account({ user, active, cfg, error, ok }) {
  const code = cfg.pix && c.pixCode({ ...cfg.pix, cents: c.parseDecimal(cfg.price, 2), txid: 'RETOMA' + user.id });
  const pay = code ? `<p>Pague R$ ${esc(cfg.price)} por Pix e use por mais 30 dias.</p><ol><li>Copie o código.</li><li>No app do banco, escolha Pix copia e cola.</li><li>Confira se quem recebe é ${esc(cfg.pix.name)} e pague.</li>${cfg.support ? '<li>Mande o comprovante no WhatsApp. O acesso é liberado depois da conferência.</li>' : ''}</ol><p class="msg">${esc(code)}</p><div class="actions"><button class="btn" type="button" data-copy="${esc(code)}">Copiar código Pix</button>${cfg.support ? `<a class="btn ghost" href="${esc(wa(cfg, `Oi! Paguei o Retoma por Pix. Meu e-mail de acesso é ${user.email}. Segue o comprovante.`))}" target="_blank" rel="noopener">Mandar comprovante</a>` : ''}</div>`
    : /^https:\/\//.test(cfg.payUrl) ? `<a class="btn" href="${esc(cfg.payUrl)}" rel="noopener">Assinar por R$ ${esc(cfg.price)}/mês</a>`
    : cfg.support ? `<a class="btn" href="https://wa.me/${esc(cfg.support)}" rel="noopener">Assinar pelo WhatsApp</a>` : '<p class="muted">As assinaturas ainda não foram abertas.</p>';
  return page('Conta', `<h1>Conta</h1>${err(error)}${ok ? `<p class="alert good" role="status">${esc(ok)}</p>` : ''}
  <section class="card"><h2>Plano</h2><p>${active ? `Acesso liberado até ${brDate(user.paid_until)}.` : `Acesso encerrado em ${brDate(user.paid_until)}. Você ainda pode ver e exportar tudo.`}</p>${pay}</section>
  <section class="card"><h2>App no celular</h2><p>Coloque o Retoma na tela do iPhone ou do Android.</p><a class="btn ghost" href="/instalar">Ver como instalar</a></section>
  <section class="card"><h2>Empresa</h2><form method="post" action="/conta" class="stack"><label>Nome<input name="company" required maxlength="80" value="${esc(user.company)}"></label><label>WhatsApp<input name="phone" required inputmode="tel" value="${esc(phoneFmt(user.phone))}"></label><button class="btn">Salvar</button></form></section>
  <section class="card"><h2>Trocar senha</h2><form method="post" action="/conta/senha" class="stack"><label>Senha atual<input type="password" name="current" required autocomplete="current-password"></label><label>Senha nova<input type="password" name="password" required minlength="8" maxlength="200" autocomplete="new-password"></label><button class="btn">Trocar senha</button></form></section>
  <section class="card"><h2>Seus dados</h2><p><a class="btn ghost" href="/conta/exportar">Baixar tudo</a></p><details><summary>Excluir conta</summary><form method="post" action="/conta/excluir" class="stack"><p>Apaga a empresa e todos os orçamentos. Não dá para desfazer.</p><label>Senha atual<input type="password" name="current" required autocomplete="current-password"></label><button class="btn danger" data-confirm="Excluir a conta e todos os orçamentos?">Excluir conta</button></form></details></section>`, { user });
}

const contact = (cfg) => (cfg.support ? `<a href="https://wa.me/${esc(cfg.support)}">WhatsApp do Retoma</a>` : 'canal de atendimento informado na contratação');

const install = (user, local = false) => page('Instalar o app', `<section class="narrow prose"><h1>Retoma na tela do celular</h1>
  <button class="btn big" id="install" hidden>Instalar agora</button>
  <h2>iPhone e iPad</h2><ol><li>Abra esta página no Safari.</li><li>Toque em Compartilhar, o quadrado com a seta para cima.</li><li>Escolha Adicionar à Tela de Início e toque em Adicionar.</li></ol>
  <h2>Android</h2><ol><li>Abra esta página no Chrome.</li><li>Toque no menu de três pontos.</li><li>Escolha Adicionar à tela inicial ou Instalar app.</li></ol>
  <p class="muted">${local ? 'No iPhone, o app instalado guarda os dados separado do Safari. Instale antes de criar o primeiro orçamento ou leve uma cópia pela página Conta.' : 'O app usa a internet para mostrar seus orçamentos sempre atualizados.'}</p></section>`, { user });

const offline = () => page('Sem internet', '<section class="narrow"><h1>Sem internet</h1><p>Confira a conexão e tente de novo. Seus orçamentos estão salvos.</p><p><a class="btn" href="/painel">Tentar de novo</a></p></section>', { bare: true });

const privacy = (cfg, user) => page('Privacidade', `<section class="narrow prose"><h1>Privacidade</h1>
  <h2>O que guardamos</h2><p>Da empresa: nome, e-mail, WhatsApp e senha embaralhada. Do cliente dela: nome, WhatsApp, itens e observações do orçamento, quando o link foi aberto e a resposta: aprovação com nome, data e hora, ou recusa com o motivo, se informado.</p>
  <h2>Para quê</h2><p>Só para montar, enviar e acompanhar orçamentos. Não vendemos dados nem mostramos anúncios.</p>
  <h2>Quem responde</h2><p>A empresa que envia o orçamento decide sobre os dados do cliente dela. O Retoma guarda esses dados em nome da empresa.</p>
  <h2>Seus direitos</h2><p>A empresa pode baixar ou excluir tudo na página Conta. Quem recebeu um orçamento pode pedir acesso ou exclusão à empresa ou a nós: ${contact(cfg)}.</p>
  <h2>Cookie</h2><p>Usamos um único cookie, para manter você conectado.</p></section>`, { user });

const terms = (cfg, user) => page('Termos', `<section class="narrow prose"><h1>Termos de uso</h1>
  <h2>O serviço</h2><p>O Retoma cria orçamentos por link e lembra quem chamar. Ele não envia mensagens sozinho, não emite nota fiscal e não recebe pagamentos do seu cliente.</p>
  <h2>Teste e preço</h2><p>O teste dura 14 dias. Depois, o plano custa R$ ${esc(cfg.price)} por mês, sem renovação automática no Pix: você paga quando quiser continuar. O acesso é liberado depois da conferência do pagamento. Sem assinatura, você continua vendo e exportando seus dados.</p>
  <h2>Sua parte</h2><p>Os valores e as condições do orçamento são de sua responsabilidade. Use só contatos de quem pediu orçamento a você.</p>
  <h2>Aprovação</h2><p>A aprovação registra nome, data e hora informados por quem abriu o link. Ela não confere a identidade da pessoa.</p>
  <h2>Cancelamento</h2><p>Você pode cancelar quando quiser. Fale com a gente: ${contact(cfg)}.</p></section>`, { user });

module.exports = { page, esc, phoneFmt, itemsTable, landing, auth, dashboard, list, quoteForm, quoteDetail, publicQuote, account, privacy, terms, simple, install, offline };

return module.exports; })({});
return { c: mods['./core'], v: mods['./views'] };
})();
