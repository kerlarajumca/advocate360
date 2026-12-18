const { randomUUID } = require('node:crypto');

const columns = 'id, name, court_type AS type, details, created_at AS "createdAt"';
const format = ({ details, ...record }) => ({ ...details, ...record });

function courtModel(pool) {
  return {
    async list() {
      const { rows: types } = await pool.query(
        `SELECT name, category, typical_matters AS "typicalMatters", created_at AS "createdAt"
         FROM court_types
         ORDER BY array_position(ARRAY['District-level civil', 'Subordinate civil', 'Sessions', 'Magistrate', 'Family', 'Special'], category), name`,
      );
      const { rows } = await pool.query(`SELECT ${columns} FROM courts ORDER BY created_at DESC, id`);
      return { types, entries: rows.map(format) };
    },
    async save(id, name, type, details) {
      const { rows } = await pool.query(id
        ? `UPDATE courts SET name = $1, court_type = $2, details = $3 WHERE id = $4 RETURNING ${columns}`
        : `INSERT INTO courts (name, court_type, details, id) VALUES ($1, $2, $3, $4) RETURNING ${columns}`,
      [name, type, details, id ?? randomUUID()]);
      return rows[0] && format(rows[0]);
    },
    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM courts WHERE id = $1', [id]);
      return rowCount > 0;
    },
  };
}

module.exports = { courtModel };
