// Social: the weekly follower count of each So Chic Gifts social media account.
//
//   GET  /api/social                            every platform with its full history (oldest first)
//   POST /api/social/platform        { name }   add a platform
//   POST /api/social/platform/delete { id }     remove a platform and its history
//   POST /api/social/entry   { platformId, followers, likes?, date, id? }   record (or fix) a count (likes: TikTok only)
//   POST /api/social/entry/delete    { id }
//
// These are the company's own accounts, not a country's, so every login can see and edit them.
// One count per platform per day: saving the same day again replaces it.
const { requireAuth } = require('../auth');
const { pool, ensureSchema } = require('../db');

const isDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

module.exports = async (req, res, [first, second]) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  await ensureSchema();

  if (!first && req.method === 'GET') {
    const [platforms, entries] = await Promise.all([
      pool.query('SELECT id, name, tracks_likes FROM social_platforms ORDER BY sort_order, id'),
      pool.query(
        `SELECT id, platform_id, followers, likes, to_char(recorded_on, 'YYYY-MM-DD') AS date
         FROM social_followers ORDER BY recorded_on, id`
      ),
    ]);
    return res.status(200).json({
      platforms: platforms.rows.map((p) => ({
        id: p.id,
        name: p.name,
        tracksLikes: p.tracks_likes,
        history: entries.rows.filter((e) => e.platform_id === p.id).map((e) => ({ id: e.id, followers: e.followers, likes: e.likes, date: e.date })),
      })),
    });
  }

  if (first === 'platform' && !second && req.method === 'POST') {
    const name = String((req.body || {}).name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!name) return res.status(400).json({ error: 'Type the name of the platform.' });
    const dup = await pool.query('SELECT 1 FROM social_platforms WHERE lower(name) = lower($1)', [name]);
    if (dup.rowCount > 0) return res.status(409).json({ error: 'That platform is already in the list.' });
    const r = await pool.query(
      `INSERT INTO social_platforms (name, sort_order) VALUES ($1, COALESCE((SELECT MAX(sort_order) FROM social_platforms), 0) + 1) RETURNING id, name`,
      [name]
    );
    return res.status(201).json(r.rows[0]);
  }

  if (first === 'platform' && second === 'delete' && req.method === 'POST') {
    const id = (req.body || {}).id;
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be a number' });
    await pool.query('DELETE FROM social_followers WHERE platform_id = $1', [id]);
    const r = await pool.query('DELETE FROM social_platforms WHERE id = $1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Platform not found' });
    return res.status(200).json({ deleted: true });
  }

  if (first === 'entry' && !second && req.method === 'POST') {
    const { platformId, followers, date, id } = req.body || {};
    const likesIn = (req.body || {}).likes;
    if (!Number.isInteger(platformId)) return res.status(400).json({ error: 'Pick a platform.' });
    if (!Number.isInteger(followers) || followers < 0 || followers > 1_000_000_000) return res.status(400).json({ error: 'Type the number of followers (a whole number).' });
    if (!isDate(date)) return res.status(400).json({ error: 'Pick a date.' });
    // Likes are only kept for platforms that count them (TikTok); empty means "not recorded".
    let likes = null;
    if (likesIn !== undefined && likesIn !== null && likesIn !== '') {
      if (!Number.isInteger(likesIn) || likesIn < 0 || likesIn > 100_000_000_000 / 100) return res.status(400).json({ error: 'Type the number of likes (a whole number).' });
      const pl = await pool.query('SELECT tracks_likes FROM social_platforms WHERE id = $1', [platformId]);
      if (pl.rowCount > 0 && pl.rows[0].tracks_likes) likes = likesIn;
    }
    if (Number.isInteger(id)) {
      const r = await pool.query(
        `UPDATE social_followers SET followers = $1, recorded_on = $2, likes = $5 WHERE id = $3 AND platform_id = $4 RETURNING id`,
        [followers, date, id, platformId, likes]
      ).catch((e) => (e.code === '23505' ? null : Promise.reject(e)));
      if (r === null) return res.status(409).json({ error: 'There is already a count for that day. Edit that one, or delete it first.' });
      if (r.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });
      return res.status(200).json({ id });
    }
    const r = await pool.query(
      `INSERT INTO social_followers (platform_id, followers, recorded_on, created_by, likes) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (platform_id, recorded_on) DO UPDATE SET followers = EXCLUDED.followers, likes = EXCLUDED.likes RETURNING id`,
      [platformId, followers, date, session.role, likes]
    ).catch((e) => (e.code === '23503' ? null : Promise.reject(e)));
    if (r === null) return res.status(404).json({ error: 'Platform not found' });
    return res.status(201).json({ id: r.rows[0].id });
  }

  if (first === 'entry' && second === 'delete' && req.method === 'POST') {
    const id = (req.body || {}).id;
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be a number' });
    const r = await pool.query('DELETE FROM social_followers WHERE id = $1', [id]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });
    return res.status(200).json({ deleted: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
