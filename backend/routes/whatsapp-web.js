const { Router, json } = require('express');
const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { normalizeIndianMobile } = require('../models/exotel-calls');

function whatsappWebRoute(pool, token = process.env.WHATSAPP_WEB_IMPORT_TOKEN) {
  const router = Router();
  router.post('/', (request, response, next) => {
    const supplied = request.get('authorization') ?? '';
    const expected = 'Bearer ' + token;
    if (!/^[a-f0-9]{64}$/i.test(token ?? '') || supplied.length !== expected.length
      || !timingSafeEqual(Buffer.from(createHash('sha256').update(supplied).digest()), createHash('sha256').update(expected).digest())) {
      return response.sendStatus(401);
    }
    next();
  }, json({ limit: '32kb' }), async (request, response) => {
    const { messageId, phone, body } = request.body ?? {};
    const mobile = normalizeIndianMobile(phone);
    if (typeof messageId !== 'string' || !/^[a-f0-9]{64}$/.test(messageId) || !mobile
      || typeof body !== 'string' || !body.trim() || body.length > 4000) return response.sendStatus(400);
    const references = [...body.matchAll(/\[Case ([^\[\]\r\n]{1,180})\]/gi)].map((match) => match[1].trim().toLowerCase());
    if (new Set(references).size > 1) return response.json({ status: 'unmatched' });
    const stored = await pool.query(`
      WITH matches AS (
        SELECT c.id FROM cases c LEFT JOIN companies co ON co.id=c.company_id
        WHERE regexp_replace(COALESCE(NULLIF(btrim(c.details->>'clientPhone'),''),
          NULLIF(btrim(co.details->>'contactMobile'),''), co.details->>'phone'), '[[:space:]().-]', '', 'g') = ANY($1::text[])
          AND ($2::text IS NULL OR lower(btrim(c.details->>'reference'))=$2)
        LIMIT 2
      )
      INSERT INTO case_messages (id,case_id,channel,body,status,direction,recipient,whatsapp_web_id)
      SELECT $3,id,'whatsapp',$4,'imported','incoming',$5,$6 FROM matches WHERE (SELECT count(*) FROM matches)=1
      ON CONFLICT (whatsapp_web_id) DO NOTHING
    `, [[mobile, mobile.slice(1), mobile.slice(-10), '0' + mobile.slice(-10)], references[0] || null,
      randomUUID(), body.trim(), mobile, messageId]);
    return response.json({ status: stored.rowCount ? 'imported' : 'skipped' });
  });
  return router;
}

module.exports = { whatsappWebRoute };
