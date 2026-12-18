CREATE TABLE IF NOT EXISTS case_types (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  code text NOT NULL UNIQUE,
  example text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS case_type_migrations (name text PRIMARY KEY);

WITH migration AS (
  INSERT INTO case_type_migrations (name)
  VALUES ('seed-supplied-case-types')
  ON CONFLICT DO NOTHING
  RETURNING name
)
INSERT INTO case_types (id, category, name, code, example)
SELECT md5('advocate360:seed-case-type:' || code)::uuid, category, case_name, code, example
FROM (VALUES
  ('Civil', 'Original Suit', 'O.S.', 'Money recovery, property declaration, injunction'),
  ('Civil', 'Original Petition', 'O.P.', 'A petition filed under a specific law using the court’s designated category'),
  ('Civil appeal', 'Appeal Suit', 'A.S.', 'Appeal against a civil decree'),
  ('Civil appeal', 'Civil Miscellaneous Appeal', 'C.M.A.', 'Appeal against an order where an appeal is available'),
  ('Civil revision', 'Civil Revision Petition', 'C.R.P.', 'Request for revisional review of a lower court proceeding'),
  ('Criminal', 'Calendar Case', 'C.C.', 'Criminal case tried by a Magistrate, such as a cheque dishonour complaint'),
  ('Criminal', 'Sessions Case', 'S.C.', 'Criminal trial before a Sessions Court'),
  ('Criminal', 'Criminal Petition', 'Crl.P.', 'Bail or quashing petition, depending on the court’s filing category'),
  ('Criminal appeal', 'Criminal Appeal', 'Crl.A.', 'Appeal against a criminal judgment or order'),
  ('Criminal revision', 'Criminal Revision Case', 'Crl.R.C.', 'Revision of a criminal court order'),
  ('Family', 'Family Court Original Petition', 'F.C.O.P.', 'Divorce or another matrimonial petition'),
  ('Motor accident claim', 'Motor Vehicle Original Petition', 'M.V.O.P.', 'Compensation claim arising from a road accident'),
  ('Execution', 'Execution Petition', 'E.P.', 'Enforcement of a decree, such as recovery of an amount awarded'),
  ('High Court writ', 'Writ Petition', 'W.P.', 'Challenge to a government or public authority action'),
  ('High Court writ appeal', 'Writ Appeal', 'W.A.', 'Appeal against an eligible Single Judge order in a writ matter')
) AS supplied(category, case_name, code, example)
CROSS JOIN migration
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS case_type_templates (
  id uuid PRIMARY KEY,
  case_type_id uuid NOT NULL REFERENCES case_types(id) ON DELETE RESTRICT,
  title text NOT NULL,
  source_name text NOT NULL,
  mime_type text NOT NULL,
  file_data bytea NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('generating', 'draft', 'saved', 'failed')),
  attempt uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS case_type_templates_type_idx ON case_type_templates (case_type_id, created_at DESC);
ALTER TABLE case_type_templates ADD COLUMN IF NOT EXISTS failure text;
