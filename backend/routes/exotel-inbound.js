const { timingSafeEqual } = require('node:crypto');
const { normalizeIndianMobile } = require('../models/exotel-calls');

const tokenPattern = /^[a-f0-9]{64}$/;

function exotelInboundRoute(pool, token = process.env.EXOTEL_INBOUND_TOKEN) {
  const secret = tokenPattern.test(token ?? '') ? Buffer.from(token, 'hex') : null;

  return async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const suppliedToken = request.params.token;
    if (!secret || !tokenPattern.test(suppliedToken) ||
        !timingSafeEqual(secret, Buffer.from(suppliedToken, 'hex'))) {
      return response.sendStatus(404);
    }

    const caller = normalizeIndianMobile(request.query.From ?? request.query.CallFrom ?? request.query.Callfrom);
    const numbers = [];
    if (request.query.Direction === 'incoming' && caller) {
      const local = caller.slice(-10);
      const { rows } = await pool.query({
        text: `
          SELECT DISTINCT c.advocate_id, a.details->>'phone' AS phone
          FROM cases c
          LEFT JOIN companies co ON co.id = c.company_id
          LEFT JOIN advocates a ON a.id = c.advocate_id
          WHERE lower(btrim(COALESCE(c.details->>'status', '')))
                NOT IN ('closed', 'disposed', 'dismissed', 'settled', 'withdrawn')
            AND regexp_replace(COALESCE(
              NULLIF(btrim(c.details->>'clientPhone'), ''),
              NULLIF(btrim(co.details->>'contactMobile'), ''),
              btrim(co.details->>'phone')
            ), '[[:space:]().-]', '', 'g') = ANY($1::text[])
          LIMIT 2
        `,
        values: [[caller, local, '0' + local, '91' + local]],
        query_timeout: 3500,
      });
      if (rows.length === 1) {
        const phone = normalizeIndianMobile(rows[0].phone);
        if (phone && phone !== caller) numbers.push(phone);
      }
    }

    if (request.query.format === 'plain') return response.type('text/plain').send(numbers.join(','));
    return response.json({ destination: { numbers }, fetch_after_attempt: false, record: false });
  };
}

module.exports = { exotelInboundRoute };
