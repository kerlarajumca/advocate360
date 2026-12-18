const { createHash, randomBytes, randomUUID } = require('node:crypto');
const hash = (token) => createHash('sha256').update(token).digest('hex');
const assignedStaff = `((u.role='junior' AND u.advocate_id=c.advocate_id) OR (u.role='clerk' AND u.id=c.clerk_id))`;
const clientScope = `(c.company_id=$1 OR (c.company_id IS NULL AND EXISTS
  (SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$2)))`;

function browserCallModel(pool) {
  return {
    async caseHistory(caseId, offset, direction, client = null) {
      const { rows } = await pool.query(`
        SELECT b.id, b.name, b.created_at AS "createdAt", b.status, b.exotel_status AS "phoneStatus",
          u.name AS recipient, b.audio IS NOT NULL AS "hasAudio",
          b.transcript, b.transcript_state AS "transcriptState", b.transcript_language AS "language",
          b.summary, b.translations, CASE WHEN b.staff_outgoing THEN 'outgoing' ELSE 'incoming' END AS direction
        FROM browser_calls b LEFT JOIN workspace_users u ON u.id=b.recipient_user_id
        WHERE b.case_id=$1 AND (b.staff_outgoing OR b.accepted_at IS NOT NULL OR b.exotel_status IS NOT NULL)
          AND b.status IN ('ended','declined') AND ($3::text IS NULL OR b.staff_outgoing=($3='outgoing'))
          AND ($4::boolean OR b.participant_client_id=$5 OR ($6::boolean AND b.participant_client_id IS NULL))
        ORDER BY b.created_at DESC, b.id LIMIT 26 OFFSET $2`, [caseId, offset, direction ?? null,!client,client?.individualId ?? null,Boolean(client?.companyId)]);
      return { entries: rows.slice(0, 25), hasMore: rows.length > 25 };
    },
    async caseAudio(caseId, id, client = null) {
      const { rows: [record] } = await pool.query(`
        SELECT audio, mime FROM browser_calls WHERE case_id=$1 AND id=$2 AND status='ended'
        AND ($3::boolean OR participant_client_id=$4 OR ($5::boolean AND participant_client_id IS NULL))`,
      [caseId,id,!client,client?.individualId ?? null,Boolean(client?.companyId)]);
      return record;
    },
    async create(companyId, individualId, caseId, recipientId, offer, cloudConsent) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      const { rowCount } = await pool.query(`
        INSERT INTO browser_calls (id, token_hash, name, phone, offer, cloud_consent, case_id, recipient_user_id, participant_client_id)
        SELECT $5,$6,COALESCE(NULLIF(c.details->>'client',''), co.details->>'name', 'Client'),
          COALESCE(NULLIF(c.details->>'clientPhone',''), co.details->>'mobile', ''),
          $7,$8,c.id,u.id,$2
        FROM cases c LEFT JOIN companies co ON co.id=c.company_id
        JOIN workspace_users u ON u.id=$4 AND ${assignedStaff} AND u.enabled AND u.password_issued
        JOIN call_staff_presence p ON p.user_id=u.id AND p.seen_at > now() - interval '15 seconds'
        WHERE c.id=$3 AND ${clientScope}
          AND NOT EXISTS (SELECT 1 FROM browser_calls b WHERE b.recipient_user_id=u.id
            AND b.status='accepted' AND b.seen_at > now() - interval '30 seconds')
      `, [companyId, individualId, caseId, recipientId, id, hash(token), offer, cloudConsent]);
      if (!rowCount) return null;
      return { id, token };
    },
    async list(userId) {
      await pool.query(`
        INSERT INTO call_staff_presence (user_id, seen_at) VALUES ($1, now())
        ON CONFLICT (user_id) DO UPDATE SET seen_at=EXCLUDED.seen_at
        WHERE call_staff_presence.seen_at < now() - interval '5 seconds'`, [userId]);
      await pool.query("UPDATE browser_calls SET status='ended', ended_at=now() WHERE status IN ('waiting','accepted') AND seen_at < now() - interval '30 seconds'");
      const { rows } = await pool.query(`
        SELECT b.id, b.name, b.phone, b.status, b.offer, b.created_at AS "createdAt", b.case_id AS "caseId",
          b.audio IS NOT NULL AS "hasAudio", b.transcript, b.transcript_state AS "transcriptState",
          b.cloud_consent AS "cloudConsent", b.transcript_language AS "transcriptLanguage",
          b.summary, b.translations,
          (b.transcript_started_at IS NULL OR b.transcript_started_at < now() - interval '10 minutes') AS "transcriptRetryReady",
          COALESCE(m.entries, '[]'::jsonb) AS cases
        FROM browser_calls b
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(item) AS entries FROM (
            SELECT id, details->>'title' AS title, details->>'reference' AS reference,
              details->>'status' AS status, details->>'advocate' AS advocate,
              details->>'nextHearing' AS hearing, details->>'practiceArea' AS matter,
              details->>'nature' AS nature, details->>'court' AS court,
              details->>'client' AS client, details->>'opposingParty' AS "opposingParty",
              details->>'number' AS "courtNumber"
            FROM cases
            WHERE id=b.case_id
            ORDER BY created_at DESC, id LIMIT 10
          ) item
        ) m ON true
        WHERE b.recipient_user_id=$1 AND b.exotel_status IS NULL AND EXISTS (
          SELECT 1 FROM cases c JOIN workspace_users u ON u.id=b.recipient_user_id AND ${assignedStaff}
          WHERE c.id=b.case_id
        )
        ORDER BY (b.status='waiting') DESC, (b.status='accepted') DESC, b.created_at DESC LIMIT 100
      `, [userId]);
      return rows;
    },
    async contacts(companyId, individualId) {
      const { rows } = await pool.query(`
        SELECT c.id AS "caseId", u.id, u.name, u.role,
          CASE WHEN NOT u.enabled OR NOT u.password_issued OR p.seen_at IS NULL OR p.seen_at <= now() - interval '15 seconds' THEN 'offline'
            WHEN EXISTS (SELECT 1 FROM browser_calls b WHERE b.recipient_user_id=u.id
              AND b.status='accepted' AND b.seen_at > now() - interval '30 seconds') THEN 'busy'
            ELSE 'online' END AS status
        FROM cases c JOIN workspace_users u ON ${assignedStaff}
        LEFT JOIN call_staff_presence p ON p.user_id=u.id WHERE ${clientScope}
        ORDER BY c.id, u.role, u.name, u.id`, [companyId, individualId]);
      return rows;
    },
    async isRecipient(id, userId) {
      const { rowCount } = await pool.query(`
        SELECT 1 FROM browser_calls b JOIN cases c ON c.id=b.case_id
        JOIN workspace_users u ON u.id=b.recipient_user_id AND ${assignedStaff}
        WHERE b.id=$1 AND b.recipient_user_id=$2`, [id, userId]);
      return rowCount > 0;
    },
    async client(id, token) {
      const { rows } = await pool.query(`
        UPDATE browser_calls SET seen_at=now() WHERE id=$1 AND token_hash=$2
        RETURNING status, answer`, [id, hash(token)]);
      return rows[0];
    },
    async update(id, action, answer) {
      const { rowCount } = await pool.query(`
        UPDATE browser_calls SET status=$2, answer=$3,
          accepted_at=CASE WHEN $2='accepted' THEN now() END,
          ended_at=CASE WHEN $2='declined' THEN now() END
        WHERE id=$1 AND status='waiting' AND seen_at >= now() - interval '30 seconds'`, [id, action, answer ?? null]).catch((error) => {
        if (error.code === '23505' && error.constraint === 'browser_calls_one_active_recipient_idx') return { rowCount: 0 };
        throw error;
      });
      return rowCount > 0;
    },
    async end(id, token) {
      await pool.query(`
        UPDATE browser_calls SET status='ended', ended_at=now()
        WHERE id=$1 AND status IN ('waiting','accepted') AND ($2::text IS NULL OR token_hash=$2)
      `, [id, token ? hash(token) : null]);
    },
    async storeAudio(id, audio, mime) {
      const { rowCount } = await pool.query(`
        UPDATE browser_calls SET audio=$2, mime=$3
        WHERE id=$1 AND accepted_at IS NOT NULL AND audio IS NULL
      `, [id, audio, mime]);
      return rowCount > 0;
    },
    async audio(id) {
      const { rows } = await pool.query('SELECT audio, mime FROM browser_calls WHERE id=$1', [id]);
      return rows[0];
    },
    async claimTranscription(id, state) {
      const { rows } = await pool.query(`
        UPDATE browser_calls SET transcript_state=$2, transcript_started_at=now()
        WHERE id=$1 AND cloud_consent AND audio IS NOT NULL AND transcript IS NULL
          AND (transcript_state IS DISTINCT FROM 'processing' OR transcript_started_at IS NULL
            OR transcript_started_at < now() - interval '10 minutes')
        RETURNING audio, mime`, [id, state]);
      return rows[0];
    },
    async transcript(id, state, value = null, language = null) {
      await pool.query('UPDATE browser_calls SET transcript_state=$2, transcript=$3, transcript_language=$4 WHERE id=$1', [id, state, value, language]);
    },
    async transcriptText(id) {
      const { rows } = await pool.query('SELECT transcript FROM browser_calls WHERE id=$1 AND cloud_consent', [id]);
      return rows[0]?.transcript;
    },
    async saveSummary(id, summary) {
      await pool.query('UPDATE browser_calls SET summary=$2 WHERE id=$1', [id, summary]);
    },
    async saveTranslation(id, language, translation) {
      await pool.query('UPDATE browser_calls SET translations=translations || jsonb_build_object($2::text, $3::text) WHERE id=$1', [id, language, translation]);
    },
  };
}

module.exports = { browserCallModel };
