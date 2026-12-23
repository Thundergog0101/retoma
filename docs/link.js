// The whole quote travels inside the link, after the "#", so no server ever receives it.
(() => {
  const { c } = Retoma;
  const encode = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decode = (s) => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0)));
  Retoma.pack = (u, q) => encode(JSON.stringify([1, u.company, u.phone, q.id, q.version, q.client, q.title, JSON.parse(q.items).map((i) => [i.desc, i.qty, i.price]), q.discount, q.notes, q.valid_until]));
  // Anyone can edit a link: check every field and recalculate the total.
  Retoma.unpack = (s) => {
    try {
      const [v, company, phone, id, version, client, title, items, discount, notes, valid] = JSON.parse(decode(s));
      const str = (x, max) => typeof x === 'string' && x.length <= max, int = (x) => Number.isSafeInteger(x) && x >= 0;
      if (v !== 1 || !str(company, 80) || !str(client, 100) || !str(title, 120) || !str(notes, 2000) || !c.parsePhone(phone) || !int(id) || !int(version) || !int(discount) || !str(valid, 10) || !c.isDate(valid)) return null;
      if (!Array.isArray(items) || !items.length || items.length > 50 || !items.every(([d, q, p]) => str(d, 200) && int(q) && int(p))) return null;
      const list = items.map(([desc, qty, price]) => ({ desc, qty, price, total: Math.round((qty * price) / 1000) }));
      const total = list.reduce((a, i) => a + i.total, 0) - discount;
      if (!int(total) || !total) return null;
      return { company, phone: c.parsePhone(phone), id, version, client, title, items: JSON.stringify(list), discount, notes, valid_until: valid, total, status: 'aberto' };
    } catch { return null; }
  };
})();
