const { randomUUID } = require('node:crypto');

const columns = 'id, name, category, code, example, created_at AS "createdAt"';

function caseTypeModel(pool) {
  return {
    async list() {
      const { rows } = await pool.query(`SELECT ${columns} FROM case_types ORDER BY category, name`);
      return rows;
    },
    async save(id, name, category, code, example) {
      const { rows } = await pool.query(id
        ? `UPDATE case_types SET name = $1, category = $2, code = $3, example = $4 WHERE id = $5 RETURNING ${columns}`
        : `INSERT INTO case_types (name, category, code, example, id) VALUES ($1, $2, $3, $4, $5) RETURNING ${columns}`,
      [name, category, code, example, id ?? randomUUID()]);
      return rows[0];
    },
    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM case_types WHERE id = $1', [id]);
      return rowCount > 0;
    },
  };
}

module.exports = { caseTypeModel };
