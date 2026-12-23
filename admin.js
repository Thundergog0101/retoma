// Tarefas do dono, no servidor:
//   node admin.js listar
//   node admin.js ativar cliente@email.com 30     (soma dias ao acesso)
//   node admin.js senha cliente@email.com         (gera senha provisória)
//   node admin.js excluir cliente@email.com       (apaga a empresa e os orçamentos dela)
//   node admin.js backup [pasta]                  (arquivo com data e hora; padrão: backups/)
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./src/db');
const c = require('./src/core');

(async () => {
  const [cmd, a, b] = process.argv.slice(2);
  const file = path.resolve(process.env.DB_FILE || path.join(__dirname, 'data', 'retoma.db'));
  if (!fs.existsSync(file)) throw new Error(`Banco não encontrado: ${file}\nDefina DB_FILE com o mesmo caminho usado pelo servidor.`);
  console.log('Banco:', file);
  const db = openDb(file);
  const find = () => {
    const acc = db.prepare('SELECT * FROM accounts WHERE email = ?').get(String(a || '').trim().toLowerCase());
    if (!acc) throw new Error('Conta não encontrada: ' + a);
    return acc;
  };
  if (cmd === 'listar') {
    console.table(db.prepare('SELECT a.email, a.company, a.phone, a.paid_until, COUNT(q.id) AS orcamentos FROM accounts a LEFT JOIN quotes q ON q.account_id = a.id GROUP BY a.id').all());
  } else if (cmd === 'ativar') {
    const days = Number(b);
    if (!Number.isInteger(days) || days < 1 || days > 400) throw new Error('Informe os dias (1 a 400).');
    db.exec('BEGIN IMMEDIATE'); // two activations at once must add up
    const acc = find(), t = c.today();
    const until = c.addDays(acc.paid_until > t ? acc.paid_until : t, days);
    db.prepare('UPDATE accounts SET paid_until = ? WHERE id = ?').run(until, acc.id);
    db.exec('COMMIT');
    console.log(`${acc.email} liberado até ${c.brDate(until)}`);
  } else if (cmd === 'senha') {
    const acc = find(), pw = c.newToken(9);
    db.prepare('UPDATE accounts SET pass = ? WHERE id = ?').run(await c.hashPassword(pw), acc.id);
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(acc.id);
    console.log(`Senha provisória de ${acc.email}: ${pw}`);
  } else if (cmd === 'excluir') {
    const acc = find();
    db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id);
    console.log('Conta excluída:', acc.email);
  } else if (cmd === 'backup') {
    const dir = path.resolve(a || path.join(__dirname, 'backups'));
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `retoma-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.prepare('VACUUM INTO ?').run(out);
    console.log('Backup salvo em', out, '| contas:', db.prepare('SELECT COUNT(*) n FROM accounts').get().n);
  } else {
    console.log('Uso: node admin.js listar | ativar <email> <dias> | senha <email> | excluir <email> | backup [pasta]');
  }
  db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
