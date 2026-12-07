const { requireAuth, requireSuper } = require('../auth');
const { pool, ensureSchema } = require('../db');

module.exports = async (req, res, [first]) => {
  if (!first && req.method === 'GET') {
    if (!await requireAuth(req, res)) return;
    await ensureSchema();
    const result = await pool.query('SELECT * FROM settings WHERE id = 1');
    const row = result.rows[0] || {};
    return res.status(200).json({
      rateThbToJpy: row.rate_thb_to_jpy ?? null,
      rateThbToMmk: row.rate_thb_to_mmk ?? null,
      rateJpyToMmk: row.rate_jpy_to_mmk ?? null,
    });
  }

  if (first === 'save' && req.method === 'POST') {
    if (!await requireSuper(req, res)) return;
    await ensureSchema();
    const thbToMmk = Number((req.body || {}).rateThbToMmk);
    const jpyToMmk = Number((req.body || {}).rateJpyToMmk);
    if (!(thbToMmk > 0) || !(jpyToMmk > 0)) return res.status(400).json({ error: 'Both rates must be more than 0' });
    // The yen/baht rate goes through kyat, the way the money really moves: JPY -> MMK -> THB.
    const thbToJpy = thbToMmk / jpyToMmk;
    await pool.query(
      `INSERT INTO settings (id, rate_thb_to_jpy, rate_thb_to_mmk, rate_mmk_to_jpy, rate_jpy_to_mmk, updated_at)
       VALUES (1, $1, $2, $3, $4, NOW())
       ON CONFLICT (id) DO UPDATE SET
         rate_thb_to_jpy = $1,
         rate_thb_to_mmk = $2,
         rate_mmk_to_jpy = $3,
         rate_jpy_to_mmk = $4,
         updated_at = NOW()`,
      [thbToJpy, thbToMmk, 1 / jpyToMmk, jpyToMmk]
    );
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
