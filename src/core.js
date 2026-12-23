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
