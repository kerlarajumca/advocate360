const { randomUUID } = require('node:crypto');

const columns = 'id, details, created_at AS "createdAt"';
const format = ({ details, ...record }) => ({ ...details, ...record });

function advocateModel(pool) {
  return {
    async list() {
      const { rows } = await pool.query(`SELECT ${columns} FROM advocates ORDER BY details->>'name', id`);
      return rows.map(format);
    },
    async save(id, details) {
      const { rows } = await pool.query(id
        ? `WITH changed AS (
            UPDATE advocates SET details = $2 WHERE id = $1 RETURNING ${columns}
          ), linked AS (
            UPDATE cases SET details = jsonb_set(cases.details, '{advocate}', to_jsonb(changed.details->>'name'))
            FROM changed WHERE cases.advocate_id = changed.id
          )
          SELECT * FROM changed`
        : `INSERT INTO advocates (id, details) VALUES ($1, $2) RETURNING ${columns}`,
      [id ?? randomUUID(), details]);
      return rows[0] && format(rows[0]);
    },
    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM advocates WHERE id = $1', [id]);
      return rowCount > 0;
    },
  };
}

module.exports = { advocateModel };
