const { Router, json, raw } = require('express');
const { randomUUID } = require('node:crypto');

const builtIns = new Set(['classic', 'soft-bell', 'bright']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ringtoneRoutes(pool) {
  const router = Router();
  router.get('/', async (_request, response) => {
    const { rows } = await pool.query('SELECT id, name FROM call_ringtones ORDER BY created_at DESC, id');
    const { rows: [settings] } = await pool.query('SELECT selection FROM call_ringtone_settings WHERE singleton');
    response.json({ selection: settings?.selection ?? 'classic', uploads: rows });
  });
  router.put('/selection', json({ limit: '2kb' }), async (request, response) => {
    const selection = request.body?.selection;
    if (!builtIns.has(selection)) {
      if (typeof selection !== 'string' || !uuid.test(selection)) return response.sendStatus(400);
      const { rowCount } = await pool.query('SELECT 1 FROM call_ringtones WHERE id=$1', [selection]);
      if (!rowCount) return response.sendStatus(404);
    }
    await pool.query(`
      INSERT INTO call_ringtone_settings (singleton, selection) VALUES (true, $1)
      ON CONFLICT (singleton) DO UPDATE SET selection=EXCLUDED.selection
    `, [selection]);
    return response.status(204).end();
  });
  router.post('/', raw({ type: 'application/octet-stream', limit: '3mb', inflate: false }), async (request, response) => {
    const name = typeof request.query.name === 'string' ? request.query.name.trim() : '';
    const data = request.body;
    if (!name || name.length > 140 || /[\\/\x00-\x1f\x7f]/.test(name) || !Buffer.isBuffer(data) || data.length < 16) return response.sendStatus(400);
    const head = data.toString('ascii', 0, 4);
    const mime = head === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE' && /\.wav$/i.test(name) ? 'audio/wav'
      : head === 'OggS' && /\.ogg$/i.test(name) ? 'audio/ogg'
      : (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224)) && /\.mp3$/i.test(name) ? 'audio/mpeg'
      : null;
    if (!mime) return response.status(400).json({ error: 'Upload a valid MP3, WAV, or Ogg audio file.' });
    const id = randomUUID();
    await pool.query('INSERT INTO call_ringtones (id, name, mime, audio) VALUES ($1,$2,$3,$4)', [id, name, mime, data]);
    return response.status(201).json({ id, name });
  });
  router.get('/:id/audio', async (request, response) => {
    if (!uuid.test(request.params.id)) return response.sendStatus(400);
    const { rows: [record] } = await pool.query('SELECT audio, mime FROM call_ringtones WHERE id=$1', [request.params.id]);
    return record ? response.set('X-Content-Type-Options', 'nosniff').type(record.mime).send(record.audio) : response.sendStatus(404);
  });
  router.use((error, _request, response, next) => {
    if (error.status === 413) return response.status(413).json({ error: 'Ringtones must be under 3 MB.' });
    return next(error);
  });
  return router;
}

module.exports = { ringtoneRoutes };
