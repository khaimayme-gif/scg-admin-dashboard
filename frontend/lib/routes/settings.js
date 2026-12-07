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
      rateThbSellMmk: row.rate_thb_sell_mmk ?? null,
    });
  }

  // The Japan admin may change only the yen rate (1 JPY = x MMK). The baht rates stay as the super
  // admin set them, and the yen/baht rate is worked out again from the saved baht selling rate.
  if (first === 'jpy' && req.method === 'POST') {
    const session = await requireAuth(req, res);
    if (!session) return;
    if (session.role !== 'japan' && session.role !== 'superadmin') return res.status(403).json({ error: 'You do not have access to this' });
    await ensureSchema();
    const jpyToMmk = Number((req.body || {}).rateJpyToMmk);
    if (!(jpyToMmk > 0)) return res.status(400).json({ error: 'The rate must be more than 0' });
    const row = (await pool.query('SELECT rate_thb_sell_mmk FROM settings WHERE id = 1')).rows[0] || {};
    if (!(row.rate_thb_sell_mmk > 0)) return res.status(400).json({ error: 'The super admin needs to set the baht rates first.' });
    await pool.query(
      `UPDATE settings SET rate_jpy_to_mmk = $1, rate_mmk_to_jpy = $2, rate_thb_to_jpy = $3, updated_at = NOW() WHERE id = 1`,
      [jpyToMmk, 1 / jpyToMmk, row.rate_thb_sell_mmk / jpyToMmk]
    );
    return res.status(200).json({ ok: true });
  }

  if (first === 'save' && req.method === 'POST') {
    if (!await requireSuper(req, res)) return;
    await ensureSchema();
    const thbToMmk = Number((req.body || {}).rateThbToMmk);
    const jpyToMmk = Number((req.body || {}).rateJpyToMmk);
    const thbSellMmk = Number((req.body || {}).rateThbSellMmk);
    if (!(thbToMmk > 0) || !(jpyToMmk > 0) || !(thbSellMmk > 0)) return res.status(400).json({ error: 'All three rates must be more than 0' });
    // The yen/baht rate goes through kyat, the way the money really moves: JPY -> MMK -> THB. The
    // kyat is turned into baht at the baht SELLING rate (what a baht costs), not the buying rate.
    const thbToJpy = thbSellMmk / jpyToMmk;
    await pool.query(
      `INSERT INTO settings (id, rate_thb_to_jpy, rate_thb_to_mmk, rate_mmk_to_jpy, rate_jpy_to_mmk, rate_thb_sell_mmk, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, NOW())
       ON CONFLICT (id) DO UPDATE SET
         rate_thb_to_jpy = $1,
         rate_thb_to_mmk = $2,
         rate_mmk_to_jpy = $3,
         rate_jpy_to_mmk = $4,
         rate_thb_sell_mmk = $5,
         updated_at = NOW()`,
      [thbToJpy, thbToMmk, 1 / jpyToMmk, jpyToMmk, thbSellMmk]
    );
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
