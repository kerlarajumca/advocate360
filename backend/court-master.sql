CREATE TABLE IF NOT EXISTS court_types (
  name text PRIMARY KEY,
  category text NOT NULL,
  typical_matters text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO court_types (name, category, typical_matters)
SELECT unnest(court_names), category, typical_matters
FROM (VALUES
  (ARRAY['Principal District Court', 'Additional District Court'], 'District-level civil', 'Civil suits and appeals within the court’s jurisdiction'),
  (ARRAY['Senior Civil Judge Court', 'Junior Civil Judge Court'], 'Subordinate civil', 'Property, contract, money recovery and other civil suits, based on jurisdiction'),
  (ARRAY['Principal District and Sessions Court', 'Additional District and Sessions Court', 'Assistant Sessions Court'], 'Sessions', 'Criminal trials and other criminal proceedings assigned to the court'),
  (ARRAY['Judicial Magistrate of First Class (JMFC)', 'Special Judicial Magistrate Court'], 'Magistrate', 'Criminal complaints, trials and other magistrate proceedings'),
  (ARRAY['Family Court'], 'Family', 'Divorce, maintenance and child custody'),
  (ARRAY['POCSO Special Court', 'SC/ST Special Court', 'CBI Court', 'ACB Court'], 'Special', 'Cases assigned under specific laws or notifications')
) AS supplied(court_names, category, typical_matters)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS courts (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  court_type text NOT NULL REFERENCES court_types(name),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS court_master_migrations (
  name text PRIMARY KEY
);

WITH migration AS (
  INSERT INTO court_master_migrations (name)
  VALUES ('register-supplied-court-types')
  ON CONFLICT DO NOTHING
  RETURNING name
)
INSERT INTO courts (id, name, court_type)
SELECT md5('advocate360:seed-court:' || court_types.name)::uuid, court_types.name, court_types.name
FROM court_types CROSS JOIN migration
WHERE NOT EXISTS (
  SELECT 1 FROM courts
  WHERE courts.name = court_types.name AND courts.court_type = court_types.name
)
ON CONFLICT (id) DO NOTHING;
