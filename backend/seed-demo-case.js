const { Pool } = require('pg');

const pool = new Pool({ connectionTimeoutMillis: 3000 });
const seed = `
  CREATE TABLE IF NOT EXISTS demo_cases (
    reference text PRIMARY KEY,
    court_id uuid NOT NULL,
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  INSERT INTO demo_cases (reference, court_id, details)
  SELECT 'A360-DEMO-001', id, jsonb_build_object(
    'title', 'Meera Rao v. Cedarline Interiors Pvt. Ltd.',
    'practiceArea', 'Civil Litigation',
    'type', 'Original Suit (O.S.)',
    'nature', 'Recovery of money',
    'state', 'Telangana',
    'district', 'Hanumakonda',
    'courtType', court_type,
    'court', name,
    'client', 'Meera Rao',
    'opposingParty', 'Cedarline Interiors Pvt. Ltd.',
    'advocate', 'Aditi Rao',
    'claimAmount', '275000',
    'status', 'Pre-filing',
    'number', '',
    'nextHearing', ''
  )
  FROM courts
  WHERE name = 'II Additional Senior Civil Judge, Hanumakonda'
    AND court_type = 'Senior Civil Judge Court'
  ORDER BY created_at, id
  LIMIT 1
  ON CONFLICT (reference) DO NOTHING;
`;

pool.query(seed)
  .then(() => pool.query("SELECT reference FROM demo_cases WHERE reference = 'A360-DEMO-001'"))
  .then(({ rowCount }) => {
    if (!rowCount) throw new Error('The sample court establishment is missing from Court Master.');
    console.log('A360-DEMO-001 is available in the shared demo cases register.');
  })
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
