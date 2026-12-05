// Chit Chit: the admin chat. You type a customer's order in plain words; an AI reads it and
// answers with a draft quotation (customer, channel, place, currency, items with catalog prices).
// Nothing is saved from here: the browser shows the draft, and "Confirm" saves it through the
// normal /api/quotations/save, so every figure is still worked out by that route.
const { requireAuth, scopeOf } = require('../auth');
const { pool, ensureSchema } = require('../db');

const MODEL = process.env.CHIT_CHIT_MODEL || 'claude-haiku-5-5';
const CHANNELS = ['tiktok', 'facebook'];
const PLACES = ['Thailand', 'Japan', 'Myanmar'];
const PAY_CURRENCIES = ['THB', 'JPY', 'MMK'];

const shape = (r) => ({
  id: r.id,
  role: r.role,
  text: r.text,
  draft: r.draft_json ? JSON.parse(r.draft_json) : null,
  quotationId: r.quotation_id,
  quoteNo: r.quote_no,
  createdAt: r.created_at,
});

const TOOL = {
  name: 'draft_quotation',
  description: 'Fill in a draft quotation from the admin\'s message. Leave out anything the message does not say.',
  input_schema: {
    type: 'object',
    properties: {
      customerName: { type: 'string', description: 'The customer who is ordering (not the person receiving the gift, unless that is the same person).' },
      channel: { type: 'string', enum: CHANNELS, description: 'Where the customer came from, if said.' },
      orderPlace: { type: 'string', enum: PLACES, description: 'Where the gift is delivered / which country the order is for, if said.' },
      payCurrency: { type: 'string', enum: PAY_CURRENCIES, description: 'The currency the customer pays in, if said (kyat = MMK, baht = THB, yen = JPY).' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The item as the admin wrote it.' },
            catalogName: { type: 'string', description: 'The exact name from the catalog list if one matches, otherwise leave out.' },
            quantity: { type: 'number', description: 'How many, default 1.' },
            sellingPrice: { type: 'number', description: 'Price per unit ONLY if the admin stated one.' },
          },
          required: ['name'],
        },
      },
      note: { type: 'string', description: 'Anything in the message that does not fit the fields (delivery date, recipient, card message...), or a short question if something important is unclear.' },
    },
    required: ['items'],
  },
};

const callModel = async (text, catalog) => {
  const list = catalog.map((c) => `[${c.country}] ${c.name}${c.menu_price === null ? '' : ` = ${c.menu_price}`}`).join('\n');
  const system =
    'You are Chit Chit, the order assistant of So Chic Gifts, a gift shop in Thailand and Japan that delivers to Myanmar customers too. ' +
    'The admin pastes a customer order in English, Burmese or a mix. Call draft_quotation with what the message says. ' +
    'Match each item to the catalog below when it clearly is one of them (use its exact name in catalogName); otherwise keep the item with only its name. ' +
    'Never invent prices, customers or items.\n\nCATALOG (country, name, selling price):\n' + (list || '(empty)');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1500,
      system,
      tools: [TOOL],
      tool_choice: { type: 'tool', name: TOOL.name },
      messages: [{ role: 'user', content: text }],
    }),
  });
  if (!r.ok) throw new Error(`AI request failed (${r.status})`);
  const data = await r.json();
  const block = (data.content || []).find((b) => b.type === 'tool_use');
  if (!block) throw new Error('The AI did not return a draft');
  return block.input || {};
};

// The AI only says what was typed; prices come from the catalog here so they can't be made up.
const buildDraft = (input, catalog, scope) => {
  const place = scope === 'japan' ? 'Japan' : scope === 'thailand' ? 'Thailand' : PLACES.includes(input.orderPlace) ? input.orderPlace : 'Thailand';
  const country = place === 'Japan' ? 'japan' : 'thailand';
  const byName = new Map(catalog.filter((c) => c.country === country).map((c) => [c.name.toLowerCase(), c]));
  const items = (Array.isArray(input.items) ? input.items : []).slice(0, 30).map((i) => {
    const hit = i.catalogName ? byName.get(String(i.catalogName).toLowerCase()) : null;
    const qty = Math.max(1, Math.min(99, Math.round(Number(i.quantity) || 1)));
    const typed = Number(i.sellingPrice);
    const unitSell = Number.isFinite(typed) && typed > 0 ? typed : hit && hit.menu_price !== null ? hit.menu_price : 0;
    const unitCost = hit && hit.original_cost !== null ? hit.original_cost : 0;
    const base = String(hit ? hit.name : i.name || '').trim();
    return {
      name: qty > 1 ? `${base} x${qty}` : base,
      sellingPrice: unitSell * qty,
      originalPrice: unitCost * qty,
      matched: !!hit,
    };
  }).filter((i) => i.name);
  return {
    customerName: String(input.customerName || '').trim(),
    channel: CHANNELS.includes(input.channel) ? input.channel : '',
    orderPlace: place,
    payCurrency: PAY_CURRENCIES.includes(input.payCurrency) ? input.payCurrency : place === 'Japan' ? 'JPY' : 'THB',
    items,
    note: String(input.note || '').trim(),
  };
};

module.exports = async (req, res, [first]) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  const scope = scopeOf(session);
  await ensureSchema();
  const who = session.username || 'admin';

  if (!first && req.method === 'GET') {
    const { rows } = await pool.query(
      `SELECT id, role, text, draft_json, quotation_id, quote_no, created_at FROM chat_messages
       WHERE username = $1 ORDER BY id DESC LIMIT 60`, [who]);
    return res.status(200).json(rows.reverse().map(shape));
  }

  if (first === 'send' && req.method === 'POST') {
    const text = String((req.body || {}).text || '').trim();
    if (!text) return res.status(400).json({ error: 'Type a message first' });
    if (text.length > 4000) return res.status(400).json({ error: 'That message is too long' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Chit Chit is not set up yet: ANTHROPIC_API_KEY is missing in Vercel.' });

    const user = await pool.query(
      `INSERT INTO chat_messages (username, role, text) VALUES ($1, 'user', $2)
       RETURNING id, role, text, draft_json, quotation_id, quote_no, created_at`, [who, text]);
    const catalog = (await pool.query(
      `SELECT country, name, menu_price, original_cost FROM items
       WHERE ($1::text IS NULL OR country = $1) ORDER BY country, category, name LIMIT 600`, [scope])).rows;

    let draft;
    let reply;
    try {
      draft = buildDraft(await callModel(text, catalog), catalog, scope);
      reply = draft.items.length ? 'Here is the quotation I understood. Check it, then confirm.' : 'I could not find any items in that message. Try again with the items.';
    } catch (err) {
      console.error('chit-chit', err);
      return res.status(502).json({ error: 'Chit Chit could not read that right now. Try again in a moment.' });
    }
    const bot = await pool.query(
      `INSERT INTO chat_messages (username, role, text, draft_json) VALUES ($1, 'assistant', $2, $3)
       RETURNING id, role, text, draft_json, quotation_id, quote_no, created_at`,
      [who, reply, draft.items.length ? JSON.stringify(draft) : null]);
    return res.status(200).json([shape(user.rows[0]), shape(bot.rows[0])]);
  }

  // The browser saved the draft as a quotation; remember which one so the chat shows it as done.
  if (first === 'linked' && req.method === 'POST') {
    const { messageId, quotationId, quoteNo } = req.body || {};
    if (!Number.isInteger(messageId) || !Number.isInteger(quotationId)) return res.status(400).json({ error: 'Invalid message' });
    await pool.query(
      `UPDATE chat_messages SET quotation_id = $1, quote_no = $2 WHERE id = $3 AND username = $4`,
      [quotationId, String(quoteNo || '').slice(0, 40), messageId, who]);
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
