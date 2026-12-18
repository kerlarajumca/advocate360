async function caseWorkload(pool) {
  const { rows } = await pool.query(`
    WITH assignments AS (
      SELECT u.id AS user_id, c.id AS case_id, c.details->>'status' AS status
      FROM workspace_users u JOIN cases c ON c.advocate_id=u.advocate_id
      WHERE u.role='junior'
      UNION ALL
      SELECT c.clerk_id, c.id, c.details->>'status'
      FROM cases c WHERE c.clerk_id IS NOT NULL
    ), counts AS (
      SELECT user_id, count(*)::int AS total,
        (count(*) FILTER (WHERE lower(btrim(status)) IN
          ('closed', 'disposed', 'dismissed', 'settled', 'withdrawn')))::int AS closed
      FROM assignments GROUP BY user_id
    )
    SELECT u.id, u.name, u.role, u.enabled, COALESCE(n.total,0) AS total,
      COALESCE(n.total-n.closed,0) AS active, COALESCE(n.closed,0) AS closed
    FROM workspace_users u LEFT JOIN counts n ON n.user_id=u.id
    WHERE u.role IN ('junior','clerk')
    ORDER BY u.role DESC, lower(u.name), u.id
  `);
  return rows;
}

module.exports = { caseWorkload };
