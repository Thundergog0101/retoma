const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/core');
const { createApp } = require('../src/server');
const { openDb } = require('../src/db');

const DAY = 864e5;
async function start(t, extra = {}) {
  let now = new Date('2026-12-23T15:00:00Z');
  const db = openDb(':memory:');
  const { server } = createApp({ db, clock: () => now, baseUrl: 'http://app.test', ...extra });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (path, body, headers = {}) => {
      const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, ...(body === undefined ? {} : { origin: 'http://app.test' }), ...headers }, body: body === undefined ? undefined : new URLSearchParams(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, to: res.headers.get('location'), text: await res.text(), headers: res.headers };
    };
    return call;
  };
  const account = async (email) => {
    const u = client();
    const r = await u('/criar-conta', { company: 'Clima <b>Bom</b>', phone: '(11) 91234-5678', email, password: 'senha-de-teste', terms: '1' });
    assert.equal(r.to, '/painel');
    return u;
  };
  return { db, client, account, advance: (d) => { now = new Date(now.getTime() + d * DAY); } };
}
const quote = (over = {}) => [['client', 'Ana Lima'], ['client_phone', '11987654321'], ['title', 'Instalação'], ['valid_until', '2027-01-20'], ['discount', '50'], ['notes', ''],
  ['item_desc', 'Split'], ['item_qty', '2'], ['item_price', '1.250,50']].map(([k, v]) => [k, over[k] ?? v]);
const token = (db, id = 1) => db.prepare('SELECT token FROM quotes WHERE id = ?').get(id).token;
const row = (db, id = 1) => db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);

test('números em formato brasileiro', () => {
  for (const [s, n] of [['1.234,56', 123456], ['1234,5', 123450], ['1234.56', 123456], ['1.500', 150000], ['R$ 90', 9000], ['0', 0]]) assert.equal(c.parseDecimal(s, 2), n, s);
  for (const s of ['', '-5', 'abc', '1,234,5', '1.23,4', '1e9', '1,999', 'NaN']) assert.equal(c.parseDecimal(s, 2), null, s);
});

test('dia comercial segue o fuso de São Paulo', () => {
  assert.equal(c.today(new Date('2026-12-24T01:00:00Z')), '2026-12-23');
  assert.equal(c.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(c.isDate('2026-02-30'), false);
});

test('fluxo completo: criar, enviar, abrir e aprovar', async (t) => {
  const { db, client, account } = await start(t);
  const u = await account('a@a.com'), guest = client();
  assert.equal((await u('/orcamentos/novo', quote())).to, '/orcamentos/1');
  assert.equal(row(db).total, 245100);
  const link = `/o/${token(db)}`;
  await guest(link + '/visto', {});
  assert.equal(row(db).views, 0, 'antes do envio não conta');
  const send = await u('/orcamentos/1/contato', {});
  assert.match(send.to, /^https:\/\/wa\.me\/5511987654321\?text=/);
  assert.equal(row(db).next_contact, '2026-12-25');
  await guest(link); // opening without the script (link preview) is not a view
  assert.equal(row(db).views, 0);
  await guest(link + '/visto', {});
  await u(link + '/visto', {});
  assert.equal(row(db).views, 1, 'a visita do dono não conta');
  assert.equal((await guest(link + '/aprovar', { name: 'Ana', version: '1' })).status, 303);
  assert.equal(row(db).status, 'aprovado');
  await guest(link + '/recusar', { reason: 'x', version: '1' });
  assert.equal(row(db).status, 'aprovado', 'resposta não muda depois');
  await u('/orcamentos/1/editar', quote({ item_price: '1' }));
  assert.equal(row(db).total, 245100, 'aprovado não é editável');
});

test('fila de contato segue 2, 3 e 5 dias e depois para', async (t) => {
  const { db, account, advance } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote());
  await u('/orcamentos/1/contato', {});
  await u('/orcamentos/1/contato', {});
  assert.equal(row(db).contacts, 1, 'dois cliques no mesmo dia contam um');
  assert.doesNotMatch((await u('/painel')).text, /Chamar hoje \(1\)/);
  for (const [days, contacts, next] of [[2, 2, '2026-12-28'], [3, 3, '2027-01-02'], [5, 4, null]]) {
    advance(days);
    assert.match((await u('/painel')).text, /Chamar hoje \(1\)/);
    await u('/orcamentos/1/contato', {});
    assert.equal(row(db).contacts, contacts);
    assert.equal(row(db).next_contact, next);
  }
});

test('não aprova versão antiga nem orçamento vencido', async (t) => {
  const { db, client, account, advance } = await start(t);
  const u = await account('a@a.com'), guest = client();
  await u('/orcamentos/novo', quote());
  const link = `/o/${token(db)}`;
  await u('/orcamentos/1/editar', quote({ item_price: '9.000' }));
  assert.equal((await guest(link + '/aprovar', { name: 'Ana', version: '1' })).status, 409);
  assert.equal(row(db).status, 'aberto');
  advance(60);
  assert.equal((await guest(link + '/aprovar', { name: 'Ana', version: '2' })).status, 409);
  assert.equal(row(db).status, 'aberto');
});

test('uma conta não acessa a outra', async (t) => {
  const { db, account } = await start(t);
  const a = await account('a@a.com'), b = await account('b@b.com');
  await a('/orcamentos/novo', quote());
  assert.equal((await b('/orcamentos/1')).status, 404);
  for (const act of ['editar', 'contato', 'adiar', 'decidir', 'excluir']) assert.equal((await b(`/orcamentos/1/${act}`, quote({ status: 'aprovado' }))).status, 404, act);
  assert.equal(row(db).status, 'aberto');
  assert.doesNotMatch((await b('/conta/exportar')).text, /Ana Lima/);
  assert.doesNotMatch((await b('/orcamentos?q=Ana')).text, /Ana Lima/);
});

test('recusa pedido de outra origem, sem sessão e gigante', async (t) => {
  const { db, client, account } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote());
  assert.equal((await u('/orcamentos/1/excluir', {}, { origin: 'http://mal.test' })).status, 403);
  assert.ok(row(db));
  assert.equal((await client()('/painel')).to, '/entrar');
  assert.equal((await u('/orcamentos/novo', quote({ notes: 'x'.repeat(200_000) }))).status, 413);
});

test('escapa HTML e não quebra com entrada hostil', async (t) => {
  const { db, client, account } = await start(t);
  const u = await account('a@a.com');
  const x = '"><script>alert(1)</script>';
  await u('/orcamentos/novo', quote({ client: x, title: x, item_desc: x, notes: x }));
  for (const text of [(await u('/painel')).text, (await u('/orcamentos/1')).text, (await u('/orcamentos/1/editar')).text, (await client()(`/o/${token(db)}`)).text]) {
    assert.ok(!text.includes('<script>alert')); assert.ok(!text.includes('Clima <b>'));
  }
  assert.equal((await u("/orcamentos?q=%25'%20OR%201=1--&p=-3")).status, 200);
});

test('validação de orçamento', async (t) => {
  const { account } = await start(t);
  const u = await account('a@a.com');
  for (const bad of [{ item_price: '-1' }, { item_qty: '0' }, { discount: '99999' }, { valid_until: '2020-01-01' }, { client_phone: '123' }, { client: ' ' }, { item_price: '999999999' }])
    assert.equal((await u('/orcamentos/novo', quote(bad))).status, 400, JSON.stringify(bad));
});

test('teste vencido: vê e exporta, mas não cria nem envia', async (t) => {
  const { account, advance } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote());
  advance(15);
  assert.equal((await u('/orcamentos/novo', quote())).to, '/conta');
  assert.equal((await u('/orcamentos/1/contato', {})).to, '/conta');
  assert.equal((await u('/orcamentos/1')).status, 200);
  assert.match((await u('/conta/exportar')).text, /Ana Lima/);
});

test('login: senha errada, limite, troca de senha e exclusão', async (t) => {
  const { db, client, account } = await start(t);
  const u = await account('a@a.com'), other = client();
  assert.equal((await other('/entrar', { email: 'A@a.com ', password: 'senha-de-teste' })).to, '/painel');
  assert.equal((await u('/conta/senha', { current: 'senha-de-teste', password: 'outra-senha-1' })).status, 200);
  assert.equal((await other('/painel')).to, '/entrar', 'outros aparelhos saem');
  assert.equal((await u('/painel')).status, 200);
  let last; for (let i = 0; i < 9; i++) last = await client()('/entrar', { email: 'a@a.com', password: 'errada' });
  assert.equal(last.status, 429);
  assert.equal((await u('/conta/excluir', { current: 'errada' })).status, 400);
  assert.equal((await u('/conta/excluir', { current: 'outra-senha-1' })).to, '/');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 0);
});

test('quantidade com ponto não vira mil vezes mais', async (t) => {
  const { db, account } = await start(t);
  const u = await account('a@a.com');
  assert.equal((await u('/orcamentos/novo', quote({ item_qty: '1.500' }))).status, 400, 'ambíguo: pergunta');
  await u('/orcamentos/novo', quote({ item_qty: '0.500', item_price: '100', discount: '' }));
  assert.equal(row(db).total, 5000);
  assert.equal(c.parseDecimal('0.500', 2), null);
  assert.equal((await u('/orcamentos/novo', quote({ item_price: '0', discount: '' }))).status, 400, 'total zero');
});

test('segundo clique no mesmo dia repete a mesma mensagem', async (t) => {
  const { account, advance } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote());
  for (const days of [0, 2, 3, 5]) {
    advance(days);
    const first = (await u('/orcamentos/1/contato', {})).to;
    assert.equal((await u('/orcamentos/1/contato', {})).to, first);
  }
});

test('botão do WhatsApp registra o contato sem redirecionar', async (t) => {
  const { db, account } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote());
  const page = (await u('/orcamentos/1')).text;
  assert.match(page, /href="https:\/\/wa\.me\/5511987654321\?text=/);
  assert.equal((await u('/orcamentos/1/contato', { js: '1' })).status, 204);
  assert.equal(row(db).contacts, 1);
});

test('orçamento vencido antes do envio pede nova validade', async (t) => {
  const { db, account, advance } = await start(t);
  const u = await account('a@a.com');
  await u('/orcamentos/novo', quote({ valid_until: '2026-12-24' }));
  advance(3);
  assert.equal((await u('/orcamentos/1/contato', {})).to, '/orcamentos/1');
  assert.equal(row(db).sent_at, null);
  assert.doesNotMatch((await u('/orcamentos/1')).text, /wa\.me/);
});

test('editar depois do envio devolve à fila e zera as visitas', async (t) => {
  const { db, client, account, advance } = await start(t);
  const u = await account('a@a.com'), guest = client();
  await u('/orcamentos/novo', quote());
  await u('/orcamentos/1/contato', {});
  await guest(`/o/${token(db)}/visto`, {});
  await guest(`/o/${token(db)}/visto`, {});
  assert.equal(row(db).views, 1, 'recarregar não conta outra visita');
  advance(3);
  await u('/orcamentos/1/editar', quote({ item_price: '900' }));
  assert.equal(row(db).views, 0);
  assert.equal(row(db).next_contact, '2026-12-26');
  assert.match(decodeURIComponent((await u('/orcamentos/1/contato', {})).to), /Segue o orçamento/);
});

test('troca de senha derruba login em andamento e exclusão não dá erro 500', async (t) => {
  const { client, account } = await start(t);
  const u = await account('a@a.com');
  let pass = 'senha-de-teste';
  for (const wait of [10, 30, 50, 70]) {
    const other = client(), next = 'senha-nova-' + wait;
    const change = u('/conta/senha', { current: pass, password: next });
    await new Promise((r) => setTimeout(r, wait));
    await other('/entrar', { email: 'a@a.com', password: pass });
    assert.equal((await change).status, 200);
    assert.equal((await other('/painel')).to, '/entrar');
    pass = next;
  }
  const all = await Promise.all([u('/conta/excluir', { current: pass }), u('/conta/senha', { current: pass, password: 'novissima-1' }), client()('/entrar', { email: 'a@a.com', password: pass })]);
  assert.ok(all.every((r) => r.status < 500));
});

test('login certo não gasta o limite; visitas não bloqueiam aprovação', async (t) => {
  const { db, client, account } = await start(t);
  const u = await account('a@a.com'), guest = client();
  for (let i = 0; i < 12; i++) assert.equal((await client()('/entrar', { email: 'a@a.com', password: 'senha-de-teste' })).status, 303);
  await u('/orcamentos/novo', quote());
  await u('/orcamentos/1/contato', {});
  for (let i = 0; i < 70; i++) await guest(`/o/${token(db)}/visto`, {});
  await guest(`/o/${token(db)}/aprovar`, { name: 'Ana', version: '1' });
  assert.equal(row(db).status, 'aprovado');
});

test('busca ignora acento e maiúscula; app instalável; URL torta não dá 500', async (t) => {
  const { client, account } = await start(t);
  const u = await account('a@a.com'), guest = client();
  await u('/orcamentos/novo', quote({ client: 'João Lima' }));
  for (const s of ['joao', 'JOÃO', 'instalacao']) assert.match((await u('/orcamentos?q=' + encodeURIComponent(s))).text, /João Lima/);
  for (const p of ['/manifest.webmanifest', '/sw.js', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-mask-512.png', '/instalar', '/offline']) assert.equal((await guest(p)).status, 200, p);
  assert.equal((await guest('//')).status, 400);
});

test('Pix copia e cola segue o padrão do Banco Central', async (t) => {
  // Example published in the BR Code manual.
  assert.equal(c.pixCode({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'BRASILIA' }),
    '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D');
  assert.match(c.pixCode({ key: 'a@a.com', name: 'João da Conceição', city: 'São Paulo', cents: 3900, txid: 'RETOMA7' }), /540539\.00.*5917Joao da Conceicao6009Sao Paulo62110507RETOMA76304[0-9A-F]{4}$/);
  const db = openDb(':memory:');
  assert.throws(() => createApp({ db, baseUrl: 'http://app.test', pix: { key: 'a@a.com' } }), /PIX_NAME/);
  db.close();
});

test('tela da conta mostra o Pix da pessoa e o WhatsApp de atendimento', async (t) => {
  const { client, account } = await start(t, { support: '5511900000000', pix: { key: 'pix@retoma.test', name: 'Retoma Teste', city: 'Sao Paulo' } });
  const u = await account('a@a.com');
  const page = (await u('/conta')).text;
  assert.match(page, /pix@retoma\.test.*540539\.00.*RETOMA1/s);
  assert.match(page, /Mandar comprovante/);
  assert.match((await client()('/')).text, /wa\.me\/5511900000000\?text=/);
});

test('docs/ está igual ao que o código gera', () => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'retoma-')), docs = path.join(__dirname, '../docs');
  require('../paginas').build(out);
  for (const f of fs.readdirSync(out, { recursive: true })) {
    if (fs.statSync(path.join(out, f)).isFile()) assert.ok(fs.readFileSync(path.join(out, f)).equals(fs.readFileSync(path.join(docs, f))), f + ': rode npm run paginas');
  }
  fs.rmSync(out, { recursive: true });
});
