const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const pool = new Pool({ connectionTimeoutMillis: 3000 });
const migrateCaseTypes = process.argv.includes('--case-types');
const sql = readFileSync(path.join(__dirname, migrateCaseTypes ? 'case-types.sql' : 'court-master.sql'), 'utf8');
pool.query(sql)
  .then(() => pool.query(migrateCaseTypes ? 'SELECT count(*)::int AS count FROM case_types' : 'SELECT count(*)::int AS count FROM court_types'))
  .then(({ rows }) => console.log(migrateCaseTypes ? `Case Types Master ready with ${rows[0].count} records.` : `Court master ready with ${rows[0].count} court types.`))
  .catch((error) => {
    console.error('Master data migration failed:', error.code ?? error.name, error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
