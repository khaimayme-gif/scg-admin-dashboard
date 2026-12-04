// So Chic Calendar: to-deliver dates from orders, plus reminders and special days the team adds.
const { requireAuth, scopeOf } = require('../auth');
const { pool, ensureSchema } = require('../db');

const KINDS = ['reminder', 'special'];

const isDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

const EVENT_COLUMNS = `id, title, kind, note, repeat_yearly, created_by,
  to_char(event_date, 'YYYY-MM-DD') AS date, to_char(end_date, 'YYYY-MM-DD') AS end_date`;

const shape = (r) => ({
  id: r.id, title: r.title, kind: r.kind, note: r.note || '', repeatYearly: r.repeat_yearly,
  date: r.date, endDate: r.end_date || '', createdBy: r.created_by,
});

module.exports = async (req, res, [first, second]) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  const scope = scopeOf(session); // 'japan' | 'thailand' | null (super admin)
  await ensureSchema();

  // GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD
  if (!first && req.method === 'GET') {
    const { from, to } = req.query || {};
    if (!isDate(from) || !isDate(to) || to < from) return res.status(400).json({ error: 'from and to must be dates' });
    if ((new Date(to) - new Date(from)) / 86400000 > 62) return res.status(400).json({ error: 'That range is too long' });

    const deliveries = await pool.query(
      `SELECT id, order_no, customer_name, recipient, country, board_stage,
              to_char(delivery_date, 'YYYY-MM-DD') AS date
       FROM orders
       WHERE delivery_date BETWEEN $1 AND $2 AND ($3::text IS NULL OR lower(btrim(country)) = $3)
       ORDER BY delivery_date, id`,
      [from, to, scope]
    );
    const events = await pool.query(
      `SELECT ${EVENT_COLUMNS} FROM calendar_events
       WHERE repeat_yearly OR (event_date <= $2 AND COALESCE(end_date, event_date) >= $1)
       ORDER BY event_date, id`,
      [from, to]
    );
    return res.status(200).json({
      deliveries: deliveries.rows.map((r) => ({
        id: r.id, orderNo: r.order_no, customerName: r.customer_name, recipient: r.recipient || '',
        country: r.country, delivered: r.board_stage === 'done' || r.board_stage === 'closed', date: r.date,
      })),
      events: events.rows.map(shape),
    });
  }

  // POST /api/calendar/event  { id?, title, date, endDate?, kind, note?, repeatYearly? }
  if (first === 'event' && !second && req.method === 'POST') {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 120);
    if (!title) return res.status(400).json({ error: 'Give the event a title.' });
    if (!isDate(b.date)) return res.status(400).json({ error: 'Pick a date.' });
    const endDate = b.endDate ? b.endDate : null;
    if (endDate && (!isDate(endDate) || endDate < b.date)) return res.status(400).json({ error: 'The end date must be on or after the start date.' });
    if (!KINDS.includes(b.kind)) return res.status(400).json({ error: 'Invalid type' });
    const note = String(b.note || '').trim().slice(0, 1000) || null;
    const repeat = Boolean(b.repeatYearly);

    if (Number.isInteger(b.id)) {
      const r = await pool.query(
        `UPDATE calendar_events SET title = $1, event_date = $2, end_date = $3, kind = $4, note = $5,
                repeat_yearly = $6, updated_at = NOW()
         WHERE id = $7 RETURNING ${EVENT_COLUMNS}`,
        [title, b.date, endDate, b.kind, note, repeat, b.id]
      );
      if (r.rowCount === 0) return res.status(404).json({ error: 'Event not found' });
      return res.status(200).json(shape(r.rows[0]));
    }
    const r = await pool.query(
      `INSERT INTO calendar_events (title, event_date, end_date, kind, note, repeat_yearly, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${EVENT_COLUMNS}`,
      [title, b.date, endDate, b.kind, note, repeat, session.role]
    );
    return res.status(201).json(shape(r.rows[0]));
  }

  // POST /api/calendar/event/delete  { id }
  if (first === 'event' && second === 'delete' && req.method === 'POST') {
    const id = (req.body || {}).id;
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be a number' });
    const r = await pool.query('DELETE FROM calendar_events WHERE id = $1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Event not found' });
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
