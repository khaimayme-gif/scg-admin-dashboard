// Customers: every sender -> recipient pair, worked out from the orders themselves, so a pair
// "registers" the moment an order is saved and stays right when an order is edited or deleted.
// What is stored separately is only what a person types: a note on each pair, and "merge" links
// for names that were spelled two ways.
//
//   GET  /api/customers                                  pairs + per-order rows for the dashboard
//   POST /api/customers/note   { country, senderKey, recipientKey, note, anniversary }
//   POST /api/customers/birthday { country, kind: 'sender'|'recipient', key, birthday }
//   POST /api/customers/merge  { country, kind: 'sender'|'recipient', fromKey, intoKey }
//
// Names match ignoring capital letters and extra spaces. Cancelled orders are left out. A Thai or
// Japan admin only ever sees their own country's orders.
const { requireAuth, scopeOf } = require('../auth');
const { pool, ensureSchema } = require('../db');

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const countryOf = (s) => norm(s);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

function toThb(amount, currency, rates) {
  if (currency === 'THB') return amount;
  if (currency === 'JPY') return rates.thbToJpy ? amount / rates.thbToJpy : null;
  if (currency === 'MMK') return rates.thbToMmk ? amount / rates.thbToMmk : null;
  return null;
}

module.exports = async (req, res, [first]) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  const scope = scopeOf(session); // 'japan' | 'thailand' | null (super admin)
  await ensureSchema();

  if (!first && req.method === 'GET') {
    const [ordersResult, settingsResult, mergesResult, notesResult, birthdaysResult] = await Promise.all([
      pool.query(
        `SELECT id, customer_name, recipient, recipient_phone, delivery_address, country, currency,
                selling_price, to_char(order_date, 'YYYY-MM-DD') AS order_date
         FROM orders
         WHERE status <> 'cancelled' AND ($1::text IS NULL OR lower(btrim(country)) = $1)
         ORDER BY order_date, id`,
        [scope]
      ),
      pool.query('SELECT * FROM settings WHERE id = 1'),
      pool.query('SELECT country, kind, from_key, into_key FROM customer_merges'),
      pool.query("SELECT country, sender_key, recipient_key, note, to_char(anniversary, 'YYYY-MM-DD') AS anniversary FROM customer_notes"),
      pool.query("SELECT country, kind, person_key, to_char(birthday, 'YYYY-MM-DD') AS birthday FROM customer_birthdays"),
    ]);
    const s = settingsResult.rows[0] || {};
    const rates = { thbToJpy: s.rate_thb_to_jpy || null, thbToMmk: s.rate_thb_to_mmk || null };

    const mergeMap = new Map(mergesResult.rows.map((m) => [`${m.country}|${m.kind}|${m.from_key}`, m.into_key]));
    const resolve = (country, kind, key) => {
      let k = key;
      for (let i = 0; i < 6; i += 1) {
        const next = mergeMap.get(`${country}|${kind}|${k}`);
        if (!next || next === k) break;
        k = next;
      }
      return k;
    };
    // Notes, anniversaries and birthdays are stored under the name they were typed for; after a
    // merge they follow the name, and one saved straight on the merged-into name wins.
    const notes = new Map();
    for (const n of notesResult.rows) {
      const sk = resolve(n.country, 'sender', n.sender_key);
      const rk = n.recipient_key ? resolve(n.country, 'recipient', n.recipient_key) : '';
      const k = `${n.country}|${sk}|${rk}`;
      const exact = sk === n.sender_key && rk === n.recipient_key;
      if (!notes.has(k) || exact) notes.set(k, { note: n.note, anniversary: n.anniversary || '' });
    }
    const birthdays = new Map();
    for (const b of birthdaysResult.rows) {
      const k = `${b.country}|${b.kind}|${resolve(b.country, b.kind, b.person_key)}`;
      if (!birthdays.has(k) || b.person_key === resolve(b.country, b.kind, b.person_key)) birthdays.set(k, b.birthday);
    }

    // Each name as it was first typed, so a name shows the way it was originally written.
    const latestName = new Map();
    for (const o of ordersResult.rows) {
      const c = countryOf(o.country);
      const sk = `${c}|sender|${norm(o.customer_name)}`;
      if (!latestName.has(sk)) latestName.set(sk, String(o.customer_name).trim());
      const rk = `${c}|recipient|${norm(o.recipient)}`;
      if (norm(o.recipient) && !latestName.has(rk)) latestName.set(rk, String(o.recipient).trim());
    }

    const pairs = new Map();
    const orders = [];
    let unconverted = 0;
    for (const o of ordersResult.rows) {
      const c = countryOf(o.country);
      const senderKey = resolve(c, 'sender', norm(o.customer_name));
      const recipientKey = norm(o.recipient) ? resolve(c, 'recipient', norm(o.recipient)) : '';
      const thb = toThb(Number(o.selling_price) || 0, o.currency, rates);
      if (thb === null) unconverted += 1;
      const sender = latestName.get(`${c}|sender|${senderKey}`) || String(o.customer_name).trim();
      const recipient = recipientKey ? latestName.get(`${c}|recipient|${recipientKey}`) || String(o.recipient).trim() : '';
      orders.push({ id: o.id, date: o.order_date, country: o.country, senderKey, sender, recipientKey, recipient, thb: thb === null ? 0 : Math.round(thb) });

      const pk = `${c}|${senderKey}|${recipientKey}`;
      const p = pairs.get(pk) || {
        country: String(o.country).trim(), countryKey: c, senderKey, sender, recipientKey, recipient,
        orders: 0, totalThb: 0, firstOrder: o.order_date, lastOrder: o.order_date, phone: '', address: '',
        note: (notes.get(pk) || {}).note || '', anniversary: (notes.get(pk) || {}).anniversary || '',
        senderBirthday: birthdays.get(`${c}|sender|${senderKey}`) || '',
        recipientBirthday: recipientKey ? birthdays.get(`${c}|recipient|${recipientKey}`) || '' : '',
      };
      p.orders += 1;
      p.totalThb += thb === null ? 0 : thb;
      if (o.order_date > p.lastOrder) p.lastOrder = o.order_date;
      if (o.order_date < p.firstOrder) p.firstOrder = o.order_date;
      // Orders come oldest first, so the newest non-empty phone and address win.
      if (o.recipient_phone && o.recipient_phone.trim()) p.phone = o.recipient_phone.trim();
      if (o.delivery_address && o.delivery_address.trim()) p.address = o.delivery_address.trim();
      pairs.set(pk, p);
    }

    return res.status(200).json({
      pairs: [...pairs.values()].map((p) => ({ ...p, totalThb: Math.round(p.totalThb) })),
      orders,
      unconverted,
    });
  }

  const sameScope = (country) => scope === null || countryOf(country) === scope;

  if (first === 'note' && req.method === 'POST') {
    const { country, senderKey, recipientKey } = req.body || {};
    if (typeof country !== 'string' || typeof senderKey !== 'string') return res.status(400).json({ error: 'Invalid request' });
    if (!sameScope(country)) return res.status(403).json({ error: 'Not allowed' });
    const note = String((req.body || {}).note || '').trim().slice(0, 1000);
    const anniversary = (req.body || {}).anniversary || null;
    if (anniversary !== null && !isDate(anniversary)) return res.status(400).json({ error: 'The anniversary must be a date.' });
    const c = countryOf(country);
    const rk = typeof recipientKey === 'string' ? recipientKey : '';
    if (!note && !anniversary) {
      await pool.query('DELETE FROM customer_notes WHERE country = $1 AND sender_key = $2 AND recipient_key = $3', [c, senderKey, rk]);
    } else {
      await pool.query(
        `INSERT INTO customer_notes (country, sender_key, recipient_key, note, anniversary) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (country, sender_key, recipient_key) DO UPDATE SET note = EXCLUDED.note, anniversary = EXCLUDED.anniversary`,
        [c, senderKey, rk, note, anniversary]
      );
    }
    return res.status(200).json({ ok: true });
  }

  if (first === 'birthday' && req.method === 'POST') {
    const { country, kind, key, birthday } = req.body || {};
    if (!['sender', 'recipient'].includes(kind) || typeof country !== 'string' || !key || typeof key !== 'string') return res.status(400).json({ error: 'Invalid request' });
    if (!sameScope(country)) return res.status(403).json({ error: 'Not allowed' });
    if (birthday && !isDate(birthday)) return res.status(400).json({ error: 'The birthday must be a date.' });
    const c = countryOf(country);
    if (!birthday) {
      await pool.query('DELETE FROM customer_birthdays WHERE country = $1 AND kind = $2 AND person_key = $3', [c, kind, key]);
    } else {
      await pool.query(
        `INSERT INTO customer_birthdays (country, kind, person_key, birthday) VALUES ($1, $2, $3, $4)
         ON CONFLICT (country, kind, person_key) DO UPDATE SET birthday = EXCLUDED.birthday`,
        [c, kind, key, birthday]
      );
    }
    return res.status(200).json({ ok: true });
  }

  if (first === 'merge' && req.method === 'POST') {
    const { country, kind, fromKey, intoKey } = req.body || {};
    if (!['sender', 'recipient'].includes(kind) || typeof country !== 'string' || !fromKey || !intoKey || typeof fromKey !== 'string' || typeof intoKey !== 'string') {
      return res.status(400).json({ error: 'Invalid request' });
    }
    if (!sameScope(country)) return res.status(403).json({ error: 'Not allowed' });
    if (fromKey === intoKey) return res.status(400).json({ error: 'Pick a different name to merge into.' });
    const c = countryOf(country);
    await pool.query(
      `INSERT INTO customer_merges (country, kind, from_key, into_key) VALUES ($1, $2, $3, $4)
       ON CONFLICT (country, kind, from_key) DO UPDATE SET into_key = EXCLUDED.into_key`,
      [c, kind, fromKey, intoKey]
    );
    // Anything that was already merged into the name that just moved follows it.
    await pool.query(`UPDATE customer_merges SET into_key = $4 WHERE country = $1 AND kind = $2 AND into_key = $3 AND from_key <> $4`, [c, kind, fromKey, intoKey]);
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
