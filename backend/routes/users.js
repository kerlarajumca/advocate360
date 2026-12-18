const { randomUUID } = require('node:crypto');
const { createPassword } = require('../models/company-password');
const { Router, json } = require('express');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const normalizeEmail = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.endsWith('@advocate360.test');

async function emailTaken(db, email, kind, id = null) {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['advocate360:login:' + email]);
  const { rows: [result] } = await db.query(`
    SELECT EXISTS (SELECT 1 FROM workspace_users WHERE email=$1 AND ($2 <> 'managed' OR id IS DISTINCT FROM $3::uuid))
      OR EXISTS (SELECT 1 FROM company_accounts WHERE login=$1 AND ($2 <> 'company' OR company_id IS DISTINCT FROM $3::uuid))
      OR EXISTS (SELECT 1 FROM main_advocate_account WHERE email=$1 AND $2 <> 'main') AS taken
  `, [email, kind, id]);
  return result.taken;
}

function userRoutes(pool) {
  const router = Router();
  router.get('/', async (_request, response) => {
    const { rows } = await pool.query(`
      SELECT u.id, u.name, u.email, u.role, u.enabled, u.advocate_id AS "advocateId",
        ARRAY(SELECT case_id FROM workspace_user_cases WHERE user_id=u.id) AS "caseIds", password_issued AS "passwordIssued", u.phone
      FROM workspace_users u
      UNION ALL
      SELECT c.id, c.details->>'name', a.login, 'company', a.login IS NOT NULL, NULL, ARRAY[]::uuid[], a.login IS NOT NULL, ''
      FROM companies c LEFT JOIN company_accounts a ON a.company_id=c.id
      UNION ALL
      SELECT NULL, 'Main Advocate', email, 'admin', true, NULL, ARRAY[]::uuid[], true, '' FROM main_advocate_account
      ORDER BY name, id`);
    return response.json({ entries: rows });
  });

  async function save(request, response) {
    const existing = request.params.id;
    const { role, advocateId, caseIds = [] } = request.body ?? {};
    const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const email = normalizeEmail(request.body?.email);
    const phone = typeof request.body?.phone === 'string' ? request.body.phone.replace(/[\s().-]/g, '') : undefined;
    if ((existing && !uuid.test(existing)) || !name || name.length > 120 || !validEmail(email)
      || !['junior','clerk','individual'].includes(role)
      || (phone && !/^\+[1-9]\d{7,14}$/.test(phone))
      || (role === 'junior' && !uuid.test(advocateId))
      || !Array.isArray(caseIds) || caseIds.length > 500 || !caseIds.every((id) => typeof id === 'string' && uuid.test(id))) {
      return response.status(400).json({ error: 'Enter a valid name, email, role, and case or advocate assignments.' });
    }
    const assigned = role === 'individual' ? [...new Set(caseIds.map((id) => id.toLowerCase()))] : [];
    const db = await pool.connect();
    const id = existing || randomUUID();
    try {
      const credentials = existing ? null : await createPassword();
      await db.query('BEGIN');
      if (await emailTaken(db, email, 'managed', id)) {
        await db.query('ROLLBACK');
        return response.status(409).json({ error: 'That sign-in email is already used.' });
      }
      const cases = await db.query('SELECT id FROM cases WHERE id=ANY($1::uuid[]) AND ($2 <> \'individual\' OR company_id IS NULL)', [assigned, role]);
      if (cases.rowCount !== assigned.length) {
        await db.query('ROLLBACK');
        return response.status(400).json({ error: 'Check the selected cases. Individual clients can only access individual cases.' });
      }
      if (existing) {
        const updated = await db.query(`
          UPDATE workspace_users SET name=$2, email=$3, advocate_id=$4, phone=COALESCE($6,phone) WHERE id=$1 AND role=$5`,
        [id, name, email, role === 'junior' ? advocateId : null, role, phone]);
        if (!updated.rowCount) {
          await db.query('ROLLBACK');
          return response.status(404).json({ error: 'User not found or role does not match.' });
        }
        await db.query('DELETE FROM workspace_user_cases WHERE user_id=$1', [id]);
      } else {
        await db.query(`
          INSERT INTO workspace_users (id,name,email,advocate_id,role,password_hash,phone) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, name, email, role === 'junior' ? advocateId : null, role, credentials.hash, phone ?? '']);
      }
      await db.query('INSERT INTO workspace_user_cases (user_id, case_id) SELECT $1, unnest($2::uuid[])', [id, assigned]);
      await db.query('COMMIT');
      return response.status(existing ? 200 : 201).json(credentials ? { login: email, password: credentials.password } : { id });
    } catch (error) {
      await db.query('ROLLBACK');
      if (error.code === '23505') return response.status(409).json({ error: 'That sign-in email is already used.' });
      if (error.code === '23503') return response.status(400).json({ error: 'Check the selected advocate and cases.' });
      throw error;
    } finally {
      db.release();
    }
  }

  router.post('/', json({ limit: '32kb' }), save);
  router.put('/main/email', json({ limit: '2kb' }), changeEmail('main'));
  router.put('/company/:id/email', json({ limit: '2kb' }), changeEmail('company'));
  router.put('/:id', json({ limit: '32kb' }), save);

  function changeEmail(kind) {
    return async (request, response) => {
      const { id } = request.params;
      const email = normalizeEmail(request.body?.email);
      if (!validEmail(email) || (kind === 'company' && !uuid.test(id))) {
        return response.status(400).json({ error: 'Enter a valid sign-in email.' });
      }
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        if (await emailTaken(db, email, kind, id)) {
          await db.query('ROLLBACK');
          return response.status(409).json({ error: 'That sign-in email is already used.' });
        }
        let credentials;
        if (kind === 'main') {
          await db.query('UPDATE main_advocate_account SET email=$1 WHERE singleton', [email]);
        } else {
          const company = await db.query('SELECT id FROM companies WHERE id=$1 FOR UPDATE', [id]);
          if (!company.rowCount) {
            await db.query('ROLLBACK');
            return response.status(404).json({ error: 'Company could not be found.' });
          }
          const account = await db.query('UPDATE company_accounts SET login=$2 WHERE company_id=$1', [id, email]);
          if (!account.rowCount) {
            const { password, hash } = await createPassword();
            await db.query('INSERT INTO company_accounts (company_id,login,password_hash) VALUES ($1,$2,$3)', [id, email, hash]);
            credentials = { login: email, password };
          }
        }
        await db.query('COMMIT');
        return response.json(credentials ?? { email });
      } catch (error) {
        await db.query('ROLLBACK');
        if (error.code === '23505') return response.status(409).json({ error: 'That sign-in email is already used.' });
        throw error;
      } finally { db.release(); }
    };
  }
  router.post('/:id/reset-password', async (request, response) => {
    if (!uuid.test(request.params.id)) return response.sendStatus(400);
    const { password, hash } = await createPassword();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const { rows: [user] } = await db.query('UPDATE workspace_users SET password_hash=$2, password_issued=true WHERE id=$1 RETURNING email', [request.params.id, hash]);
      await db.query('DELETE FROM demo_sessions WHERE workspace_user_id=$1', [request.params.id]);
      await db.query('COMMIT');
      return user ? response.json({ login: user.email, password }) : response.sendStatus(404);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  });
  router.put('/:id/access', json({ limit: '2kb' }), async (request, response) => {
    const { id } = request.params;
    const { enabled } = request.body ?? {};
    if (!uuid.test(id) || typeof enabled !== 'boolean') return response.sendStatus(400);
    if (id.toLowerCase() === request.workspaceUser?.userId) return response.status(400).json({ error: 'You cannot disable your own account.' });
    const result = await pool.query(`
      WITH changed AS (UPDATE workspace_users SET enabled=$2 WHERE id=$1 RETURNING id),
      revoked AS (DELETE FROM demo_sessions WHERE workspace_user_id IN (SELECT id FROM changed) AND NOT $2)
      SELECT id FROM changed`, [id, enabled]);
    return response.sendStatus(result.rowCount ? 204 : 404);
  });
  return router;
}

module.exports = { userRoutes };
