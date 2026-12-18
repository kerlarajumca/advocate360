const { Pool } = require('pg');

const pool = new Pool({ connectionTimeoutMillis: 3000 });
pool.query(`
  CREATE TABLE IF NOT EXISTS templates (
    id text PRIMARY KEY,
    document jsonb NOT NULL,
    paper_size text NOT NULL CHECK (paper_size IN ('a4', 'letter', 'legal', 'a5')),
    revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )
`)
  .then(() => console.log('Template storage ready.'))
  .catch((error) => {
    console.error('Template migration failed:', error.code ?? error.name);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
