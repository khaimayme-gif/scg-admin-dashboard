// Assets: a small shared drive for pictures and PDFs (logos, notes to customers, payment details).
// Folders can nest; every folder and file is marked Everyone / Thailand / Japan. A Thai or Japan
// admin only ever sees (and can only open) items marked Everyone or their own country; the super
// admin sees everything.
//
//   GET    /api/assets?folder=ID                  one folder's contents (no ID = top level)
//   GET    /api/assets/file/ID[?download=1]       the file itself
//   POST   /api/assets/folder   { name, parentId, visibility }
//   POST   /api/assets/upload   { folderId, name, dataUrl, visibility }
//   POST   /api/assets/share    { id, enabled }                  turn a file's public link on or off
//   POST   /api/assets/preview  { id, dataUrl }                  a small copy of a picture for link previews
//   POST   /api/assets/update   { kind: 'folder'|'file', id, name?, visibility? }
//   DELETE /api/assets/delete/:kind/:id           folders must be empty first
//
// Files are kept in the database as base64 text, the same way item photos are, and the browser
// shrinks big pictures before uploading, so a file is capped at about 3 MB.
const crypto = require('crypto');
const { requireAuth, scopeOf } = require('../auth');
const { pool, ensureSchema } = require('../db');

const VISIBILITIES = ['all', 'thailand', 'japan'];
const DATA_URL = /^data:(image\/(?:jpeg|png|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
const MAX_BYTES = 3_200_000;
const PREVIEW_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;
const MAX_PREVIEW_CHARS = 600_000;

const cleanName = (v) => String(v || '').trim().replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').slice(0, 120);
const visibleSql = '($1::text IS NULL OR visibility IN (\'all\', $1))';

module.exports = async (req, res, [first, second, third]) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  const scope = scopeOf(session); // 'japan' | 'thailand' | null (super admin)
  await ensureSchema();

  // A Thai or Japan admin may only mark things Everyone or their own country.
  const allowedVisibility = (v) => VISIBILITIES.includes(v) && (scope === null || v === 'all' || v === scope);

  if (!first && req.method === 'GET') {
    const raw = new URL(req.url, 'http://localhost').searchParams.get('folder');
    let folder = null;
    if (raw) {
      if (!/^\d+$/.test(raw)) return res.status(400).json({ error: 'Invalid folder' });
      const f = await pool.query(`SELECT id, name, parent_id, visibility FROM asset_folders WHERE id = $2 AND ${visibleSql}`, [scope, raw]);
      if (f.rowCount === 0) return res.status(404).json({ error: 'Folder not found' });
      folder = f.rows[0];
    }
    // The path back to the top, for the breadcrumb.
    const path = [];
    let cursor = folder;
    for (let i = 0; cursor && i < 20; i += 1) {
      path.unshift({ id: cursor.id, name: cursor.name });
      if (!cursor.parent_id) break;
      const up = await pool.query('SELECT id, name, parent_id FROM asset_folders WHERE id = $1', [cursor.parent_id]);
      cursor = up.rows[0] || null;
    }
    const parentId = folder ? folder.id : null;
    const [folders, files] = await Promise.all([
      pool.query(
        `SELECT id, name, visibility FROM asset_folders
         WHERE ${visibleSql} AND parent_id IS NOT DISTINCT FROM $2::int ORDER BY lower(name)`,
        [scope, parentId]
      ),
      pool.query(
        `SELECT id, name, mime, size, visibility, share_token, (preview IS NOT NULL) AS has_preview, to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS created
         FROM assets WHERE ${visibleSql} AND folder_id IS NOT DISTINCT FROM $2::int ORDER BY lower(name)`,
        [scope, parentId]
      ),
    ]);
    return res.status(200).json({
      folder: folder ? { id: folder.id, name: folder.name, visibility: folder.visibility } : null,
      path,
      folders: folders.rows,
      files: files.rows,
    });
  }

  if (first === 'file' && second && req.method === 'GET') {
    if (!/^\d+$/.test(second)) return res.status(400).json({ error: 'id must be a number' });
    const r = await pool.query(`SELECT name, mime, data FROM assets WHERE id = $2 AND ${visibleSql}`, [scope, second]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'File not found' });
    const download = new URL(req.url, 'http://localhost').searchParams.get('download') === '1';
    res.setHeader('Content-Type', r.rows[0].mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(r.rows[0].name)}`);
    return res.status(200).send(Buffer.from(r.rows[0].data, 'base64'));
  }

  if (first === 'folder' && req.method === 'POST') {
    const { parentId, visibility } = req.body || {};
    const name = cleanName((req.body || {}).name);
    if (!name) return res.status(400).json({ error: 'Give the folder a name.' });
    if (!allowedVisibility(visibility)) return res.status(400).json({ error: 'Invalid visibility' });
    if (parentId != null) {
      if (!Number.isInteger(parentId)) return res.status(400).json({ error: 'Invalid folder' });
      const p = await pool.query(`SELECT 1 FROM asset_folders WHERE id = $2 AND ${visibleSql}`, [scope, parentId]);
      if (p.rowCount === 0) return res.status(404).json({ error: 'Folder not found' });
    }
    const r = await pool.query(
      `INSERT INTO asset_folders (name, parent_id, visibility, created_by) VALUES ($1, $2, $3, $4) RETURNING id, name, visibility`,
      [name, parentId ?? null, visibility, session.role]
    );
    return res.status(201).json(r.rows[0]);
  }

  if (first === 'upload' && req.method === 'POST') {
    const { folderId, dataUrl, visibility, previewUrl } = req.body || {};
    const name = cleanName((req.body || {}).name);
    if (!name) return res.status(400).json({ error: 'The file needs a name.' });
    if (!allowedVisibility(visibility)) return res.status(400).json({ error: 'Invalid visibility' });
    const match = typeof dataUrl === 'string' ? DATA_URL.exec(dataUrl) : null;
    if (!match) return res.status(400).json({ error: 'Only pictures (JPG, PNG, WebP, GIF) and PDFs can be uploaded.' });
    const size = Buffer.byteLength(match[2], 'base64');
    if (size > MAX_BYTES) return res.status(413).json({ error: 'That file is too big (about 3 MB at most).' });
    if (folderId != null) {
      if (!Number.isInteger(folderId)) return res.status(400).json({ error: 'Invalid folder' });
      const p = await pool.query(`SELECT 1 FROM asset_folders WHERE id = $2 AND ${visibleSql}`, [scope, folderId]);
      if (p.rowCount === 0) return res.status(404).json({ error: 'Folder not found' });
    }
    // A small JPEG copy (made by the browser) that link previews use; optional.
    const pm = typeof previewUrl === 'string' && previewUrl.length <= MAX_PREVIEW_CHARS ? PREVIEW_URL.exec(previewUrl) : null;
    const r = await pool.query(
      `INSERT INTO assets (folder_id, name, mime, size, data, visibility, created_by, preview) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, mime, size, visibility`,
      [folderId ?? null, name, match[1], size, match[2], visibility, session.role, pm ? pm[1] : null]
    );
    return res.status(201).json(r.rows[0]);
  }

  // A public link: anyone who has it can open and download the file, no login. Turning it off (or
  // on again) gives a fresh link, so an old one stops working for good.
  if (first === 'share' && req.method === 'POST') {
    const { id, enabled } = req.body || {};
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid request' });
    // A short code (11 characters, about 66 bits): long enough that nobody can guess one.
    let r;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        r = await pool.query(
          `UPDATE assets SET share_token = CASE WHEN $3::boolean THEN COALESCE(share_token, $4) ELSE NULL END
           WHERE id = $2 AND ${visibleSql} RETURNING share_token`,
          [scope, id, Boolean(enabled), enabled ? crypto.randomBytes(8).toString('base64url') : null]
        );
        break;
      } catch (e) {
        if (e.code !== '23505' || attempt === 2) throw e; // the code was already taken: draw another
      }
    }
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.status(200).json({ shareToken: r.rows[0].share_token });
  }

  if (first === 'preview' && req.method === 'POST') {
    const { id, dataUrl } = req.body || {};
    const m = Number.isInteger(id) && typeof dataUrl === 'string' && dataUrl.length <= MAX_PREVIEW_CHARS ? PREVIEW_URL.exec(dataUrl) : null;
    if (!m) return res.status(400).json({ error: 'Invalid preview' });
    const r = await pool.query(`UPDATE assets SET preview = $3 WHERE id = $2 AND ${visibleSql} RETURNING id`, [scope, id, m[1]]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.status(200).json({ ok: true });
  }

  if (first === 'update' && req.method === 'POST') {
    const { kind, id, visibility } = req.body || {};
    if (!['folder', 'file'].includes(kind) || !Number.isInteger(id)) return res.status(400).json({ error: 'Invalid request' });
    const table = kind === 'folder' ? 'asset_folders' : 'assets';
    const name = (req.body || {}).name === undefined ? null : cleanName((req.body || {}).name);
    if (name !== null && !name) return res.status(400).json({ error: 'The name cannot be empty.' });
    if (visibility !== undefined && !allowedVisibility(visibility)) return res.status(400).json({ error: 'Invalid visibility' });
    const r = await pool.query(
      `UPDATE ${table} SET name = COALESCE($3, name), visibility = COALESCE($4, visibility)
       WHERE id = $2 AND ${visibleSql} RETURNING id`,
      [scope, id, name, visibility ?? null]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.status(200).json({ ok: true });
  }

  if (first === 'delete' && second && third && req.method === 'DELETE') {
    if (!['folder', 'file'].includes(second) || !/^\d+$/.test(third)) return res.status(400).json({ error: 'Invalid request' });
    if (second === 'folder') {
      const inside = await pool.query(
        `SELECT (SELECT COUNT(*) FROM assets WHERE folder_id = $1) + (SELECT COUNT(*) FROM asset_folders WHERE parent_id = $1) AS n`,
        [third]
      );
      if (Number(inside.rows[0].n) > 0) return res.status(409).json({ error: 'Empty the folder first (move or delete what is inside).' });
    }
    const table = second === 'folder' ? 'asset_folders' : 'assets';
    const r = await pool.query(`DELETE FROM ${table} WHERE id = $2 AND ${visibleSql}`, [scope, third]);
    if (r.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    return res.status(200).json({ deleted: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
