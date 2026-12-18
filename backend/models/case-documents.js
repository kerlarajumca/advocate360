const { randomUUID } = require('node:crypto');

const columns = `id, name, title, mime_type AS "mimeType", octet_length(file_data) AS size, description,
  CASE WHEN analysis_status = 'processing' AND analysis_started_at < now() - interval '10 minutes'
    THEN 'failed' ELSE analysis_status END AS "analysisStatus", created_at AS "createdAt",
    COALESCE(parent_document_id,id) AS "documentId", version_number AS version`;
const clientColumns = `d.id, d.name, d.mime_type AS "mimeType", octet_length(d.file_data) AS size, d.created_at AS "createdAt"`;
const clientScope = `(c.company_id=$2 OR (c.company_id IS NULL AND EXISTS (
  SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$3
)))`;

function caseDocumentModel(pool) {
  return {
    async shareInCall(callId, companyId, tokenHash, { name, mimeType, data }, individualId = null) {
      const { rows } = await pool.query(`
        WITH active_call AS (
          SELECT b.id, b.case_id FROM browser_calls b JOIN cases c ON c.id=b.case_id
          WHERE b.id=$1 AND (c.company_id=$2 OR (c.company_id IS NULL AND EXISTS (
            SELECT 1 FROM workspace_user_cases WHERE user_id=$8 AND case_id=c.id
          ))) AND b.token_hash=$3 AND b.status='accepted'
            AND b.seen_at >= now() - interval '30 seconds'
          FOR UPDATE OF b
        )
        INSERT INTO case_documents (id, case_id, browser_call_id, name, mime_type, file_data, uploader_company_id, uploader_client_id)
        SELECT $4, case_id, id, $5, $6, $7, $2, $8 FROM active_call
        RETURNING id, name, mime_type AS "mimeType", created_at AS "createdAt"
      `, [callId, companyId, tokenHash, randomUUID(), name, mimeType, data, individualId]);
      return rows[0];
    },
    async listShared(callId) {
      const { rows } = await pool.query(`SELECT ${columns}, case_id AS "caseId"
        FROM case_documents WHERE browser_call_id=$1 ORDER BY created_at DESC, id`, [callId]);
      return rows;
    },
    async shareFromStaff(callId, { name, mimeType, data }) {
      const { rows: [file] } = await pool.query(`
        INSERT INTO case_documents(id,case_id,browser_call_id,name,mime_type,file_data)
        SELECT $2,case_id,id,$3,$4,$5 FROM browser_calls
        WHERE id=$1 AND status='accepted' AND seen_at>=now()-interval '30 seconds'
        RETURNING id,name,mime_type AS "mimeType"`, [callId,randomUUID(),name,mimeType,data]);
      return file;
    },
    async canReadShared(callId, companyId, individualId, hash) {
      const { rowCount } = await pool.query(`SELECT 1 FROM browser_calls b JOIN cases c ON c.id=b.case_id
        WHERE b.id=$1 AND b.token_hash=$4 AND ${clientScope}
          AND (b.participant_client_id IS NOT DISTINCT FROM $3::uuid
            OR (NOT b.staff_outgoing AND b.participant_client_id IS NULL))`, [callId,companyId,individualId,hash]);
      return rowCount > 0;
    },
    async sharedFile(callId, id) {
      const { rows } = await pool.query(`SELECT name, mime_type AS "mimeType", file_data AS data
        FROM case_documents WHERE browser_call_id=$1 AND id=$2`, [callId, id]);
      return rows[0];
    },
    async sharedCaseId(callId, id) {
      const { rows: [record] } = await pool.query('SELECT case_id FROM case_documents WHERE browser_call_id=$1 AND id=$2', [callId, id]);
      return record?.case_id;
    },
    async list(caseId) {
      const { rows } = await pool.query(`SELECT latest.*, history.versions FROM (SELECT DISTINCT ON (COALESCE(parent_document_id,id)) ${columns},
        COALESCE(review @> '{"marks":[{"resolved":false}]}'::jsonb, false) AS "reviewPending"
        FROM case_documents WHERE case_id = $1 ORDER BY COALESCE(parent_document_id,id),version_number DESC) latest
        CROSS JOIN LATERAL (
          SELECT jsonb_agg(to_jsonb(version_row) ORDER BY version_row.version) AS versions
          FROM (SELECT ${columns} FROM case_documents
            WHERE case_id=$1 AND (id=latest."documentId" OR parent_document_id=latest."documentId")) version_row
        ) history
        ORDER BY latest."createdAt" DESC,latest.id`, [caseId]);
      return rows;
    },
    async withUpload(caseId, data, operation, client = null) {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('SELECT id FROM cases WHERE id=$1 FOR UPDATE', [caseId]);
        if (await caseDocumentModel(db).hasContent(caseId, data, client)) {
          await db.query('ROLLBACK');
          return { duplicate: true };
        }
        const result = await operation(caseDocumentModel(db));
        await db.query('COMMIT');
        return result;
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally { db.release(); }
    },
    async hasContent(caseId, data, client = null) {
      const { rowCount } = await pool.query(`SELECT 1 FROM case_documents WHERE case_id=$1 AND sha256(file_data)=sha256($2::bytea)
        AND ($3::boolean OR uploader_company_id=$4 OR uploader_client_id=$5) LIMIT 1`,
      [caseId,data,!client,client?.companyId ?? null,client?.individualId ?? null]);
      return rowCount > 0;
    },
    async comparisonFiles(caseId, mimeType) {
      const { rows } = await pool.query(`SELECT name,mime_type AS "mimeType",file_data AS data FROM case_documents
        WHERE case_id=$1 AND octet_length(file_data)<=5242880 AND
          (mime_type=$2 OR (mime_type LIKE 'image/%' AND $2 LIKE 'image/%'))
        ORDER BY created_at DESC LIMIT 6`, [caseId,mimeType]);
      return rows;
    },
    async versions(caseId, id) {
      const { rows } = await pool.query(`SELECT ${columns} FROM case_documents
        WHERE case_id=$1 AND COALESCE(parent_document_id,id)=$2 ORDER BY version_number DESC`, [caseId,id]);
      return rows;
    },
    async addVersion(caseId, rootId, baseId, file, reader) {
      const { rows } = await pool.query(`
        WITH latest AS (
          SELECT d.id,d.version_number FROM case_documents d JOIN cases c ON c.id=d.case_id
          WHERE c.id=$1 AND COALESCE(d.parent_document_id,d.id)=$2
            AND ($7::boolean OR c.advocate_id=$8 OR c.clerk_id=$9)
          ORDER BY d.version_number DESC LIMIT 1
        )
        INSERT INTO case_documents(id,case_id,parent_document_id,version_number,name,mime_type,file_data)
        SELECT $3,$1,$2,version_number+1,$4,$5,$6 FROM latest WHERE latest.id=$10 RETURNING ${columns}`,
      [caseId,rootId,randomUUID(),file.name,file.mimeType,file.data,!reader,reader?.advocateId ?? null,
        reader?.role === 'clerk' ? reader.userId : null,baseId]);
      return rows[0];
    },
    async create(caseId, name, mimeType, data, analyze, reader = null) {
      const attempt = analyze ? randomUUID() : null;
      const { rows } = await pool.query(`
        INSERT INTO case_documents (id, case_id, name, mime_type, file_data, analysis_status, analysis_started_at, analysis_attempt)
        SELECT $1, id, $3, $4, $5, CASE WHEN $6::uuid IS NULL THEN 'not_requested' ELSE 'processing' END,
          CASE WHEN $6 IS NOT NULL THEN now() END, $6
        FROM cases WHERE id=$2 AND ($7::boolean OR advocate_id=$8 OR clerk_id=$9) RETURNING ${columns}
      `, [randomUUID(), caseId, name, mimeType, data, attempt, !reader,
        reader?.role === 'junior' ? reader.advocateId : null, reader?.role === 'clerk' ? reader.userId : null]);
      return { record: rows[0], attempt };
    },
    async clientList(caseId, companyId, individualId) {
      const { rows } = await pool.query(`SELECT ${clientColumns}
        FROM cases c LEFT JOIN case_documents d ON d.case_id=c.id
          AND (d.uploader_company_id=$2 OR d.uploader_client_id=$3)
        WHERE c.id=$1 AND ${clientScope}
        ORDER BY d.created_at DESC, d.id`, [caseId, companyId, individualId]);
      return rows.length ? rows.filter(({ id }) => id !== null) : null;
    },
    async clientCreate(caseId, companyId, individualId, { name, mimeType, data }) {
      const { rows: [document] } = await pool.query(`
        INSERT INTO case_documents AS d (id,case_id,name,mime_type,file_data,uploader_company_id,uploader_client_id)
        SELECT $4,c.id,$5,$6,$7,$2,$3 FROM cases c WHERE c.id=$1 AND ${clientScope}
        RETURNING ${clientColumns}`, [caseId, companyId, individualId, randomUUID(), name, mimeType, data]);
      return document;
    },
    async clientFile(caseId, companyId, individualId, id) {
      const { rows: [document] } = await pool.query(`
        SELECT d.name,d.mime_type AS "mimeType",d.file_data AS data
        FROM cases c JOIN case_documents d ON d.case_id=c.id
        WHERE c.id=$1 AND ${clientScope} AND d.id=$4 AND (d.uploader_company_id=$2 OR d.uploader_client_id=$3)
      `, [caseId, companyId, individualId, id]);
      return document;
    },
    async file(caseId, id) {
      const { rows } = await pool.query('SELECT name, mime_type AS "mimeType", file_data AS data FROM case_documents WHERE case_id = $1 AND id = $2', [caseId, id]);
      return rows[0];
    },
    async remove(caseId, id) {
      const { rowCount } = await pool.query('DELETE FROM case_documents WHERE case_id = $1 AND id = $2', [caseId, id]);
      return rowCount > 0;
    },
    async claim(caseId, id) {
      const attempt = randomUUID();
      const { rows } = await pool.query(`
        UPDATE case_documents SET analysis_status = 'processing', analysis_started_at = now(), analysis_attempt = $3
        WHERE case_id = $1 AND id = $2 AND mime_type NOT LIKE 'video/%' AND mime_type <> 'audio/ogg' AND (
          analysis_status IN ('not_requested', 'failed') OR
          (analysis_status = 'complete' AND title IS NULL) OR
          (analysis_status = 'processing' AND analysis_started_at < now() - interval '10 minutes')
        )
        RETURNING name, mime_type AS "mimeType", file_data AS data
      `, [caseId, id, attempt]);
      return rows[0] && { ...rows[0], attempt };
    },
    async finish(caseId, id, attempt, analysis) {
      await pool.query(`
        UPDATE case_documents SET title = COALESCE($4, title), description = COALESCE($5, description),
          analysis_status = CASE WHEN $4::text IS NULL THEN 'failed' ELSE 'complete' END,
          analysis_attempt = NULL
        WHERE case_id = $1 AND id = $2 AND analysis_attempt = $3
      `, [caseId, id, attempt, analysis?.title ?? null, analysis?.description ?? null]);
    },
  };
}

module.exports = { caseDocumentModel };
