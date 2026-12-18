const { randomUUID } = require('node:crypto');

const columns = `id, title, source_name AS "sourceName", body, failure, created_at AS "createdAt",
  CASE WHEN status = 'generating' AND updated_at < now() - interval '2 minutes' THEN 'failed' ELSE status END AS status`;

function caseTypeTemplateModel(pool) {
  return {
    async list(caseTypeId) {
      const { rows } = await pool.query(`SELECT ${columns} FROM case_type_templates WHERE case_type_id = $1 ORDER BY created_at DESC, id`, [caseTypeId]);
      return rows;
    },
    async create(caseTypeId, file) {
      const attempt = randomUUID();
      const { rows } = await pool.query(`
        INSERT INTO case_type_templates (id, case_type_id, title, source_name, mime_type, file_data, status, attempt)
        SELECT $1, id, $3, $4, $5, $6, 'generating', $7 FROM case_types WHERE id = $2
        RETURNING ${columns}, (SELECT name FROM case_types WHERE id = $2) AS "caseType"
      `, [randomUUID(), caseTypeId, file.name.replace(/\.[^.]+$/, '').slice(0, 160) || 'Untitled template', file.name, file.mimeType, file.data, attempt]);
      if (!rows.length) return null;
      const { caseType, ...record } = rows[0];
      return { record, caseType, attempt };
    },
    async retry(caseTypeId, id) {
      const attempt = randomUUID();
      const { rows } = await pool.query(`
        UPDATE case_type_templates SET status = 'generating', attempt = $3, failure = NULL, updated_at = now()
        WHERE case_type_id = $1 AND id = $2 AND
          (status = 'failed' OR (status = 'generating' AND updated_at < now() - interval '2 minutes'))
        RETURNING source_name AS name, mime_type AS "mimeType", file_data AS data,
          (SELECT name FROM case_types WHERE id = $1) AS "caseType"
      `, [caseTypeId, id, attempt]);
      return rows[0] && { ...rows[0], attempt };
    },
    async finish(id, attempt, body, failure = null) {
      await pool.query(`
        UPDATE case_type_templates SET body = COALESCE($3, ''), status = CASE WHEN $3::text IS NULL THEN 'failed' ELSE 'draft' END,
          attempt = NULL, failure = $4, updated_at = now()
        WHERE id = $1 AND attempt = $2
      `, [id, attempt, body, failure]);
    },
    async save(caseTypeId, id, title, body) {
      const { rows } = await pool.query(`
        UPDATE case_type_templates SET title = $3, body = $4, status = 'saved', updated_at = now()
        WHERE case_type_id = $1 AND id = $2 AND status IN ('draft', 'saved')
        RETURNING ${columns}
      `, [caseTypeId, id, title, body]);
      return rows[0];
    },
  };
}

module.exports = { caseTypeTemplateModel };
