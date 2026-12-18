const { createHash, randomBytes } = require('node:crypto');
const { verifyPassword } = require('./company-password');

const tokenPattern = /^[a-f0-9]{64}$/;
const hashToken = (token) => tokenPattern.test(token ?? '') ? createHash('sha256').update(token).digest('hex') : null;

function demoSessionModel(pool, { mainPasswordHash } = {}) {
  const sessionLifetime = 60 * 60 * 1000;
  const rememberLifetime = 30 * 24 * sessionLifetime;
  return {
    rememberLifetime,
    async authenticate(email, password) {
      if (typeof email !== 'string' || typeof password !== 'string' || email.length > 254 || password.length > 256) return null;
      email = email.trim().toLowerCase();
      const { rows: [admin] } = await pool.query('SELECT email FROM main_advocate_account WHERE singleton AND email=$1', [email]);
      if (admin) {
        const valid = mainPasswordHash ? await verifyPassword(password, mainPasswordHash) : password === 'Advocate360Demo!';
        return valid ? { email, role: 'admin' } : null;
      }
      const { rows: [managed] } = await pool.query(`
        SELECT id AS "userId", name, role, advocate_id AS "advocateId", password_hash AS "passwordHash"
        FROM workspace_users WHERE email=$1 AND enabled AND password_issued`, [email]);
      if (managed) return await verifyPassword(password, managed.passwordHash) ? { email, ...managed } : null;
      const { rows: [account] } = await pool.query('SELECT company_id AS "companyId", password_hash FROM company_accounts WHERE login=$1', [email]);
      return await verifyPassword(password, account?.password_hash)
        ? { email, role: 'company', companyId: account.companyId, passwordHash: account.password_hash } : null;
    },
    async create(previousToken, remember, user) {
      const token = randomBytes(32).toString('hex');
      const { rowCount } = await pool.query(`
        WITH revoked AS (
          DELETE FROM demo_sessions WHERE token_hash = $3 OR expires_at <= now()
        )
        INSERT INTO demo_sessions (token_hash, expires_at, company_id, workspace_user_id, production_admin)
        SELECT $1, now() + $2::bigint * interval '1 millisecond', $4::uuid, $6::uuid, $8
        WHERE ($4::uuid IS NULL OR EXISTS (
          SELECT 1 FROM company_accounts WHERE company_id=$4 AND password_hash=$5 AND login=$7 FOR UPDATE
        )) AND ($6::uuid IS NULL OR EXISTS (
          SELECT 1 FROM workspace_users WHERE id=$6 AND enabled AND password_hash=$5 AND email=$7 FOR UPDATE
        )) AND ($4::uuid IS NOT NULL OR $6::uuid IS NOT NULL OR EXISTS (
          SELECT 1 FROM main_advocate_account WHERE singleton AND email=$7 FOR SHARE
        ))
      `, [hashToken(token), remember ? rememberLifetime : sessionLifetime, hashToken(previousToken), user.companyId ?? null,
        user.passwordHash ?? null, user.userId ?? null, user.email, Boolean(mainPasswordHash && user.role === 'admin')]);
      return rowCount ? token : null;
    },
    async active(token) {
      const hash = hashToken(token);
      if (!hash) return false;
      const { rows: [session] } = await pool.query(`
        SELECT s.company_id AS "companyId", COALESCE(u.email,a.login,m.email) AS email, u.name, u.role,
          u.id AS "userId", u.advocate_id AS "advocateId"
        FROM demo_sessions s LEFT JOIN company_accounts a USING (company_id)
        LEFT JOIN workspace_users u ON u.id=s.workspace_user_id
        CROSS JOIN main_advocate_account m
        WHERE token_hash=$1 AND expires_at > now() AND (s.workspace_user_id IS NULL OR u.enabled)
          AND (s.workspace_user_id IS NOT NULL OR s.company_id IS NOT NULL OR s.production_admin=$2)
      `, [hash, Boolean(mainPasswordHash)]);
      if (!session) return null;
      if (session.userId) return session;
      return session.companyId ? { email: session.email, companyId: session.companyId, role: 'company' }
        : { email: session.email, role: 'admin' };
    },
    async remove(token) {
      const hash = hashToken(token);
      if (hash) await pool.query('DELETE FROM demo_sessions WHERE token_hash = $1', [hash]);
    },
  };
}

module.exports = { demoSessionModel };
