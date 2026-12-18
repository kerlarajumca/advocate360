const columns = 'document, paper_size AS "paperSize", revision';

function templateModel(pool) {
  return {
    async find(id) {
      const { rows } = await pool.query(`SELECT ${columns} FROM templates WHERE id = $1`, [id]);
      return rows[0] ?? null;
    },
    async save(id, document, paperSize, revision) {
      const values = [id, document, paperSize];
      const { rows } = revision === 0
        ? await pool.query(`INSERT INTO templates (id, document, paper_size) VALUES ($1, $2, $3)
            ON CONFLICT (id) DO NOTHING RETURNING ${columns}`, values)
        : await pool.query(`UPDATE templates SET document = $2, paper_size = $3, revision = revision + 1,
            updated_at = now() WHERE id = $1 AND revision = $4 RETURNING ${columns}`, [...values, revision]);
      return rows[0];
    },
  };
}

module.exports = { templateModel };
