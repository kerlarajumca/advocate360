const { randomUUID } = require('node:crypto');
const { createPassword } = require('./company-password');

const columns = 'id, details, created_at AS "createdAt"';
const format = ({ details, ...record }) => ({ ...details, ...record });

function companyModel(pool) {
  return {
    async list() {
      const { rows } = await pool.query(`SELECT ${columns} FROM companies ORDER BY details->>'name', id`);
      return rows.map(format);
    },
    async save(id, details) {
      if (id) {
        const { rows } = await pool.query(`UPDATE companies SET details = $2 WHERE id = $1 RETURNING ${columns}`, [id, details]);
        return rows[0] && format(rows[0]);
      }
      const companyId = randomUUID();
      const login = `company-${companyId}@advocate360.test`;
      const { password, hash } = await createPassword();
      const { rows } = await pool.query(`WITH company AS (
        INSERT INTO companies (id, details) VALUES ($1, $2) RETURNING ${columns}
      ), account AS (
        INSERT INTO company_accounts (company_id, login, password_hash) SELECT id, $3, $4 FROM company
      )
      SELECT * FROM company`, [companyId, details, login, hash]);
      return { ...format(rows[0]), credentials: { login, password } };
    },
    async resetPassword(id) {
      const { password, hash } = await createPassword();
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('SELECT id FROM companies WHERE id=$1 FOR UPDATE', [id]);
        const { rows: [account] } = await db.query(`
          INSERT INTO company_accounts (company_id, login, password_hash)
          SELECT id, $2, $3 FROM companies WHERE id=$1
          ON CONFLICT (company_id) DO UPDATE SET password_hash=EXCLUDED.password_hash
          RETURNING login`, [id, `company-${id}@advocate360.test`, hash]);
        await db.query('DELETE FROM demo_sessions WHERE company_id=$1', [id]);
        await db.query('COMMIT');
        return account && { login: account.login, password };
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    },
    async importLegacy(id, details, createdAt) {
      await pool.query(`WITH imported AS (
        INSERT INTO legacy_imports (resource, id) VALUES ('companies', $1)
        ON CONFLICT DO NOTHING RETURNING id
      )
      INSERT INTO companies (id, details, created_at)
      SELECT id, $2, $3 FROM imported ON CONFLICT DO NOTHING`, [id, details, createdAt]);
    },
    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM companies WHERE id = $1', [id]);
      return rowCount > 0;
    },
  };
}

module.exports = { companyModel };
