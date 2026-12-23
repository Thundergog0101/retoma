// Demonstração local com dados inventados: npm run demo
// Fica só na memória, some ao fechar, e só abre neste computador.
const { createApp } = require('./src/server');
const { openDb } = require('./src/db');
const c = require('./src/core');

const LOGIN = { email: 'demo@retoma.test', password: 'demonstracao' };

async function seed(db) {
  const now = Date.now(), day = 864e5, iso = (d) => new Date(now + d * day).toISOString(), date = (d) => c.addDays(c.today(), d);
  const acc = db.prepare('INSERT INTO accounts (email, pass, company, phone, paid_until, created_at) VALUES (?,?,?,?,?,?)')
    .run(LOGIN.email, await c.hashPassword(LOGIN.password), 'Clima Exemplo', '11900000000', date(365), iso(-60)).lastInsertRowid;
  const add = db.prepare(`INSERT INTO quotes (account_id, token, client, client_phone, title, items, discount, total, notes, valid_until, status, sent_at, contacts, next_contact, last_contact_day, first_view, last_view, views, decided_at, decided_by, reason, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // name, service, [description, qty, price in cents][], status, contacts, days to next contact, views
  const rows = [
    ['Paula Exemplo', 'Manutenção preventiva', [['Limpeza de split', 4, 18000]], 'aprovado', 1, null, 2],
    ['Condomínio Modelo', 'Climatização do salão', [['Cassete 36.000 BTU instalado', 2, 890000]], 'recusado', 3, null, 4],
    ['Rogério Exemplo', 'Instalação de 1 split', [['Split 9.000 BTU instalado', 1, 245000]], 'aprovado', 2, null, 3],
    ['Padaria Fictícia', 'Ar-condicionado da loja', [['Piso-teto 48.000 BTU', 1, 780000], ['Tubulação extra (m)', 6, 9500]], 'aberto', 2, 0, 3],
    ['Marina Exemplo', 'Instalação de 3 splits', [['Split 12.000 BTU instalado', 3, 285000], ['Suporte externo', 3, 9000]], 'aberto', 1, 0, 1],
    ['Escritório Teste', 'Troca de equipamento', [['Split 18.000 BTU instalado', 1, 398000]], 'aberto', 1, 0, 0],
    ['Lucas Exemplo', 'Infraestrutura para split', [['Ponto de infraestrutura', 2, 65000]], 'aberto', 1, 1, 0],
    ['Clínica Imaginária', 'Climatização de 2 salas', [['Split 12.000 BTU instalado', 2, 285000]], 'aberto', 0, null, 0],
  ];
  for (const [client, title, it, status, contacts, next, views] of rows) {
    const items = it.map(([desc, q, price]) => ({ desc, qty: q * 1000, price, total: q * price }));
    const total = items.reduce((a, i) => a + i.total, 0), sent = contacts > 0, done = status !== 'aberto';
    add.run(acc, c.newToken(18), client, '11900000000', title, JSON.stringify(items), 0, total, 'Garantia de 90 dias no serviço.', date(12), status,
      sent ? iso(-4) : null, contacts, next === null ? null : date(next), sent ? date(-2) : null, views ? iso(-3) : null, views ? iso(-1) : null, views,
      done ? iso(0) : null, done ? client : null, status === 'recusado' ? 'Vamos deixar para o próximo semestre.' : null, iso(-5));
  }
}

module.exports = { seed, LOGIN };

if (require.main === module) (async () => {
  const port = Number(process.env.PORT) || 3000, db = openDb(':memory:');
  await seed(db);
  createApp({ db, baseUrl: `http://localhost:${port}` }).server.listen(port, 'localhost', () => console.log(`Demonstração em http://localhost:${port} | ${LOGIN.email} | ${LOGIN.password}`));
})();
