const { randomUUID } = require('node:crypto');
const clientScope = `(c.company_id=$1 OR (c.company_id IS NULL AND EXISTS
  (SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$2)))`;

function outgoingBrowserCalls(pool) {
  return {
    async create(caseId, reader, offer, recording, cloudConsent) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const { rows: [matter] } = await db.query(`SELECT c.details->>'client' AS name FROM cases c
          WHERE c.id=$1 AND ($2::boolean OR c.advocate_id=$3 OR c.clerk_id=$4)
          AND (c.company_id IS NOT NULL OR EXISTS (SELECT 1 FROM workspace_user_cases WHERE case_id=c.id))
          FOR UPDATE`, [caseId,!reader,reader?.advocateId ?? null,reader?.role === 'clerk' ? reader.userId : null]);
        if (!matter) { await db.query('ROLLBACK'); return null; }
        await db.query(`UPDATE browser_calls SET status='ended',ended_at=now()
          WHERE case_id=$1 AND staff_outgoing AND status IN ('waiting','accepted') AND seen_at < now()-interval '30 seconds'`, [caseId]);
        const { rows: [call] } = await db.query(`INSERT INTO browser_calls
          (id,token_hash,name,phone,offer,case_id,staff_outgoing,caller_staff_id,recording_consent,cloud_consent)
          VALUES($1,'',$2,'',$3,$4,true,$5,$6,$7)
          ON CONFLICT (case_id) WHERE staff_outgoing AND status IN ('waiting','accepted') DO NOTHING RETURNING id`,
        [randomUUID(),matter.name || 'Client',offer,caseId,reader?.userId ?? null,recording === true, recording === true && cloudConsent === true]);
        await db.query('COMMIT');
        return call;
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally { db.release(); }
    },
    async staff(id, reader, end = false) {
      const { rows: [call] } = await pool.query(`UPDATE browser_calls b SET
        status=CASE WHEN $5 AND b.status IN ('waiting','accepted') THEN 'ended' ELSE b.status END,
        ended_at=CASE WHEN $5 AND b.status IN ('waiting','accepted') THEN now() ELSE b.ended_at END,
        seen_at=now()
        FROM cases c WHERE b.id=$1 AND b.staff_outgoing AND c.id=b.case_id
          AND b.caller_staff_id IS NOT DISTINCT FROM $2::uuid
          AND ($2 IS NULL OR c.advocate_id=$3 OR c.clerk_id=$4)
          AND (b.status NOT IN ('waiting','accepted') OR b.seen_at >= now()-interval '30 seconds' OR $5)
        RETURNING b.status,b.answer,b.recording_consent AS "recordingConsent"`,
      [id,reader?.userId ?? null,reader?.advocateId ?? null,reader?.role === 'clerk' ? reader.userId : null,end]);
      return call;
    },
    async incoming(companyId, individualId) {
      const { rows } = await pool.query(`SELECT b.id,b.offer,c.details->>'title' AS title,b.recording_consent AS "recordingRequested",
        b.cloud_consent AS "transcriptionRequested",
        COALESCE(u.name,'Main Advocate') AS caller
        FROM browser_calls b JOIN cases c ON c.id=b.case_id LEFT JOIN workspace_users u ON u.id=b.caller_staff_id
        WHERE ${clientScope} AND b.staff_outgoing AND b.status='waiting' AND b.seen_at>=now()-interval '30 seconds'
        ORDER BY b.created_at DESC LIMIT 20`, [companyId,individualId]);
      return rows;
    },
    async client(companyId, individualId, id, tokenHash, status, answer, recording, cloudConsent) {
      const { rows: [call] } = await pool.query(`UPDATE browser_calls b SET status=COALESCE($5,b.status),
        answer=COALESCE($6,b.answer),token_hash=CASE WHEN $5='accepted' THEN $4 ELSE b.token_hash END,
        recording_consent=CASE WHEN $5='accepted' THEN b.recording_consent AND $7 ELSE b.recording_consent END,
        cloud_consent=CASE WHEN $5='accepted' THEN b.cloud_consent AND $7 AND $8 ELSE b.cloud_consent END,
        participant_client_id=CASE WHEN $5='accepted' THEN $2 ELSE b.participant_client_id END,
        accepted_at=CASE WHEN $5='accepted' THEN now() ELSE b.accepted_at END,
        ended_at=CASE WHEN $5 IN ('declined','ended') THEN now() ELSE b.ended_at END
        FROM cases c WHERE b.case_id=c.id AND ${clientScope} AND b.id=$3 AND b.staff_outgoing
        AND (CASE WHEN $5 IN ('accepted','declined') THEN b.status='waiting'
          ELSE $4<>'' AND b.token_hash=$4 AND b.participant_client_id IS NOT DISTINCT FROM $2::uuid END)
        AND ($5 IS DISTINCT FROM 'ended' OR b.status='accepted')
        AND (b.seen_at>=now()-interval '30 seconds' OR b.status IN ('ended','declined'))
        RETURNING b.status`, [companyId,individualId,id,tokenHash,status ?? null,answer ?? null,recording === true,cloudConsent === true]);
      return call;
    },
  };
}
module.exports = { outgoingBrowserCalls };
