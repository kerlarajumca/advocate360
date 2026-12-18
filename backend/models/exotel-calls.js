const { randomUUID } = require('node:crypto');

const clientScope = `(c.company_id=$1 OR (c.company_id IS NULL AND EXISTS (
  SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$2
)))`;
const normalizeIndianMobile = (phone) => {
  const value = typeof phone === 'string' ? phone.replace(/[\s().-]/g, '') : '';
  if (/^\+91[6-9]\d{9}$/.test(value)) return value;
  if (/^(?:0|91)?[6-9]\d{9}$/.test(value)) return '+91' + value.slice(-10);
  return '';
};

function exotelCallModel(pool) {
  return {
    async reserve(companyId, individualId, caseId, recipientId, cloudConsent, staff = null) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const { rows: [contact] } = staff ? await db.query(`
          SELECT COALESCE(NULLIF(c.details->>'client',''),co.details->>'name','Client') AS name,
            COALESCE(NULLIF(btrim(c.details->>'clientPhone'),''), NULLIF(btrim(co.details->>'contactMobile'),''), co.details->>'phone') AS client_phone,
            CASE WHEN $2::boolean THEN $6::text ELSE COALESCE(NULLIF(btrim(u.phone),''),a.details->>'phone') END AS staff_phone
          FROM cases c LEFT JOIN companies co ON co.id=c.company_id
          LEFT JOIN workspace_users u ON u.id=$5 AND u.enabled
          LEFT JOIN advocates a ON a.id=u.advocate_id
          WHERE c.id=$1 AND ($2 OR (u.id IS NOT NULL AND (c.advocate_id=$3 OR c.clerk_id=$4)))
          FOR UPDATE OF c
        `, [caseId, staff.admin, staff.advocateId, staff.clerkId, recipientId, staff.adminPhone]) : await db.query(`
          SELECT COALESCE(NULLIF(c.details->>'client',''),co.details->>'name','Client') AS name,
            COALESCE(NULLIF(c.details->>'clientPhone',''), NULLIF(co.details->>'contactMobile',''), co.details->>'phone') AS client_phone,
            COALESCE(NULLIF(u.phone,''),a.details->>'phone') AS staff_phone
          FROM cases c LEFT JOIN companies co ON co.id=c.company_id
          LEFT JOIN advocates a ON a.id=c.advocate_id
          JOIN workspace_users u ON u.id=$4 AND u.enabled AND
            ((u.role='junior' AND u.advocate_id=c.advocate_id) OR (u.role='clerk' AND u.id=c.clerk_id))
          WHERE c.id=$3 AND ${clientScope} FOR UPDATE OF c, u
        `, [companyId, individualId, caseId, recipientId]);
        if (!contact) { await db.query('ROLLBACK'); return { error: 'Case contact could not be found.' }; }
        const from = normalizeIndianMobile(contact.staff_phone);
        const to = normalizeIndianMobile(contact.client_phone);
        if (!from || !to || from === to) {
          await db.query('ROLLBACK');
          return { error: 'The case and assigned staff member need different, valid Indian mobile numbers.' };
        }
        const { rowCount } = await db.query(`
          SELECT 1 FROM browser_calls WHERE exotel_status IS NOT NULL AND
            ((case_id=$1 AND created_at > now() - interval '1 minute')
              OR ((case_id=$1 OR recipient_user_id=$2) AND exotel_status IN ('starting','queued','in-progress','unconfirmed') AND status <> 'ended'))
          LIMIT 1`, [caseId, recipientId]);
        if (rowCount) { await db.query('ROLLBACK'); return { error: 'A phone call is already pending or was requested recently.' }; }
        const id = randomUUID();
        await db.query(`
          INSERT INTO browser_calls (id, token_hash, name, phone, offer, status, cloud_consent, case_id, recipient_user_id, exotel_status, exotel_next_check_at)
          VALUES ($1,'',$2,$3,'{}','dialing',$4,$5,$6,'starting',now()+interval '2 minutes')
        `, [id, contact.name, to, cloudConsent, caseId, recipientId]);
        await db.query('COMMIT');
        return { id, from, to };
      } catch (error) {
        await db.query('ROLLBACK');
        if (error.code === '23505') return { error: 'A phone call is already pending.' };
        throw error;
      } finally { db.release(); }
    },
    async sent(id, sid) {
      await pool.query("UPDATE browser_calls SET exotel_sid=$2, exotel_status='queued', exotel_next_check_at=now() WHERE id=$1", [id,sid]);
    },
    async finish(id, status, audio = null, talked = false) {
      await pool.query(`
        UPDATE browser_calls SET exotel_status=$2, status='ended', exotel_next_check_at=NULL,
          ended_at=COALESCE(ended_at,now()), accepted_at=CASE WHEN $4 THEN COALESCE(accepted_at, created_at) ELSE accepted_at END,
          audio=$3, mime=CASE WHEN $3::bytea IS NULL THEN NULL ELSE 'audio/mpeg' END
        WHERE id=$1`, [id,status,audio,talked]);
    },
    async reschedule(id, status, seconds) {
      await pool.query(`
        UPDATE browser_calls SET exotel_status=$2, exotel_next_check_at=now()+$3::int*interval '1 second',
          ended_at=CASE WHEN $2='recording' THEN COALESCE(ended_at,now()) ELSE ended_at END
        WHERE id=$1`, [id,status,seconds]);
    },
    async due() {
      const { rows } = await pool.query(`
        WITH pending AS (
          SELECT id FROM browser_calls WHERE exotel_next_check_at <= now()
          ORDER BY exotel_next_check_at LIMIT 4 FOR UPDATE SKIP LOCKED
        )
        UPDATE browser_calls b SET exotel_next_check_at=now()+interval '90 seconds'
        FROM pending p WHERE b.id=p.id
        RETURNING b.id, b.exotel_sid AS sid, b.exotel_status AS state, b.ended_at AS "endedAt",
          b.created_at AS "createdAt", b.cloud_consent AS "cloudConsent"`);
      return rows;
    },
    async status(companyId, individualId, id) {
      const { rows: [record] } = await pool.query(`
        SELECT b.exotel_status AS status FROM browser_calls b JOIN cases c ON c.id=b.case_id
        WHERE b.id=$3 AND b.exotel_status IS NOT NULL AND ${clientScope}`, [companyId, individualId, id]);
      return record;
    },
  };
}

module.exports = { exotelCallModel, normalizeIndianMobile };
