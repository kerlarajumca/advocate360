const scope = 'c.id=$1 AND ($2::boolean OR c.advocate_id=$3 OR c.clerk_id=$4)';
const fields = 'id, body, status, direction, recipient, created_at AS "createdAt"';

function caseMessages(pool) {
  return {
    async list(keys, channel, offset) {
      const { rows } = await pool.query(`SELECT m.id, m.body, m.status, m.direction, m.recipient, m.created_at AS "createdAt"
        FROM case_messages m JOIN cases c ON c.id=m.case_id WHERE ${scope} AND m.channel=$5
        ORDER BY m.created_at DESC, m.id DESC LIMIT 26 OFFSET $6`, [...keys, channel, offset]);
      return { entries: rows.slice(0, 25), hasMore: rows.length > 25 };
    },
    async contact(keys) {
      const { rows: [row] } = await pool.query(`SELECT COALESCE(NULLIF(btrim(c.details->>'clientPhone'),''),
        NULLIF(btrim(co.details->>'contactMobile'),''), co.details->>'phone') AS phone
        FROM cases c LEFT JOIN companies co ON co.id=c.company_id WHERE ${scope}`, keys);
      return row?.phone;
    },
    async clientEmail(keys) {
      const { rows: [row] } = await pool.query(`SELECT c.details->>'clientEmail' AS email,
        c.details->>'reference' AS reference FROM cases c WHERE ${scope}`, keys);
      return row ?? {};
    },
    async insert(keys, { id, channel, body, status, direction, recipient }) {
      const { rows: [row] } = await pool.query(`INSERT INTO case_messages(id,case_id,channel,body,status,direction,recipient)
        SELECT $5,c.id,$6,$7,$8,$9,$10 FROM cases c WHERE ${scope}
        ON CONFLICT (id) DO NOTHING RETURNING ${fields}`, [...keys, id, channel, body, status, direction, recipient]);
      return row;
    },
    async finish(id, status) {
      await pool.query('UPDATE case_messages SET status=$2 WHERE id=$1', [id, status]);
    },
  };
}

module.exports = { caseMessages };
