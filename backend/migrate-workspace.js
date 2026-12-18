const pool = require('./models/database');

pool.query(`
  CREATE TABLE IF NOT EXISTS demo_sessions (
    token_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX IF NOT EXISTS demo_sessions_expiry_idx ON demo_sessions (expires_at);
  ALTER TABLE demo_sessions ADD COLUMN IF NOT EXISTS production_admin boolean NOT NULL DEFAULT false;
  CREATE TABLE IF NOT EXISTS main_advocate_account (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    email text NOT NULL
  );
  INSERT INTO main_advocate_account (singleton,email) VALUES (true,'admin@example.test') ON CONFLICT DO NOTHING;
  ALTER TABLE main_advocate_account ADD COLUMN IF NOT EXISTS callback_phone text;

  CREATE TABLE IF NOT EXISTS companies (
    id uuid PRIMARY KEY,
    details jsonb NOT NULL,
    created_at timestamptz DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS cases (
    id uuid PRIMARY KEY,
    court_id uuid,
    details jsonb NOT NULL,
    created_at timestamptz DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS company_accounts (
    company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    login text UNIQUE NOT NULL,
    password_hash text NOT NULL
  );
  ALTER TABLE demo_sessions ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES company_accounts(company_id) ON DELETE CASCADE;
  ALTER TABLE cases ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id) ON DELETE RESTRICT;
  CREATE INDEX IF NOT EXISTS cases_company_idx ON cases (company_id);
  UPDATE cases SET company_id = companies.id FROM companies
  WHERE cases.company_id IS NULL AND cases.details->>'companyId' = companies.id::text;
  CREATE TABLE IF NOT EXISTS demo_cases (
    reference text PRIMARY KEY,
    court_id uuid NOT NULL,
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS legacy_imports (
    resource text NOT NULL,
    id uuid NOT NULL,
    PRIMARY KEY (resource, id)
  );
  CREATE TABLE IF NOT EXISTS advocates (
    id uuid PRIMARY KEY,
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE cases ADD COLUMN IF NOT EXISTS advocate_id uuid REFERENCES advocates(id) ON DELETE RESTRICT;
  CREATE INDEX IF NOT EXISTS cases_advocate_idx ON cases (advocate_id);
  CREATE TABLE IF NOT EXISTS workspace_users (
    id uuid PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL, password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('advocate','junior','clerk','individual')),
    advocate_id uuid REFERENCES advocates(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((role='junior') = (advocate_id IS NOT NULL))
  );
  CREATE TABLE IF NOT EXISTS workspace_user_cases (
    user_id uuid REFERENCES workspace_users(id) ON DELETE CASCADE,
    case_id uuid REFERENCES cases(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, case_id)
  );
  ALTER TABLE demo_sessions ADD COLUMN IF NOT EXISTS workspace_user_id uuid REFERENCES workspace_users(id) ON DELETE CASCADE;
  ALTER TABLE workspace_users ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';
  ALTER TABLE cases ADD COLUMN IF NOT EXISTS clerk_id uuid REFERENCES workspace_users(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS cases_clerk_idx ON cases (clerk_id);
  DO $$
  BEGIN
    IF EXISTS (
      SELECT a.case_id FROM workspace_user_cases a JOIN workspace_users u ON u.id=a.user_id
      WHERE u.role='clerk' GROUP BY a.case_id HAVING count(*)>1
    ) THEN RAISE EXCEPTION 'Resolve cases with multiple existing clerk assignments before migrating';
    END IF;
  END $$;
  UPDATE cases c SET clerk_id=a.user_id
  FROM workspace_user_cases a JOIN workspace_users u ON u.id=a.user_id
  WHERE c.id=a.case_id AND u.role='clerk' AND c.clerk_id IS NULL;
  DELETE FROM workspace_user_cases a USING workspace_users u WHERE a.user_id=u.id AND u.role='clerk';
  WITH seed AS (
    INSERT INTO legacy_imports (resource, id)
    VALUES ('sample-advocates', md5('advocate360:sample-advocates')::uuid)
    ON CONFLICT DO NOTHING RETURNING id
  )
  INSERT INTO advocates (id, details)
  SELECT md5('advocate360:advocate:' || enrollment)::uuid,
    jsonb_build_object('name', name, 'enrollment', enrollment, 'practice', practice, 'email', email, 'phone', '')
  FROM (VALUES
    ('Aditi Rao', 'DEMO-ADV-001', 'Civil Litigation', 'aditi.rao@example.test'),
    ('Rohan Menon', 'DEMO-ADV-002', 'Commercial and Contract Disputes', 'rohan.menon@example.test'),
    ('Nisha Varma', 'DEMO-ADV-003', 'Family Law', 'nisha.varma@example.test'),
    ('Arjun Desai', 'DEMO-ADV-004', 'Criminal Litigation', 'arjun.desai@example.test')
  ) AS samples(name, enrollment, practice, email) CROSS JOIN seed
  ON CONFLICT (id) DO NOTHING;
  ALTER TABLE workspace_users ADD COLUMN IF NOT EXISTS password_issued boolean NOT NULL DEFAULT true;
  DELETE FROM demo_sessions WHERE workspace_user_id IN (SELECT id FROM workspace_users WHERE role='advocate');

  -- Match existing full-access accounts to their advocate records by email.
  WITH matched AS (
    SELECT DISTINCT ON (u.id) u.id AS user_id, a.id AS advocate_id
    FROM workspace_users u JOIN advocates a ON lower(btrim(a.details->>'email'))=u.email
    WHERE u.role='advocate'
    ORDER BY u.id, a.id
  )
  UPDATE workspace_users u SET role='junior', advocate_id=m.advocate_id
  FROM matched m WHERE u.id=m.user_id;

  INSERT INTO advocates (id, details)
  SELECT md5('advocate360:converted-advocate:' || id)::uuid,
    jsonb_build_object('name',name,'email',email,'enrollment','','practice','','phone','')
  FROM workspace_users WHERE role='advocate'
  ON CONFLICT (id) DO NOTHING;
  UPDATE workspace_users SET role='junior', advocate_id=md5('advocate360:converted-advocate:' || id)::uuid
  WHERE role='advocate';

  WITH candidate AS (
    SELECT a.id, COALESCE(NULLIF(btrim(a.details->>'name'), ''), 'Junior Advocate') AS name,
      lower(btrim(a.details->>'email')) AS email
    FROM advocates a
    WHERE NOT EXISTS (SELECT 1 FROM workspace_users u WHERE u.advocate_id=a.id)
  ), numbered AS (
    SELECT *, row_number() OVER (PARTITION BY email ORDER BY id) AS duplicate FROM candidate
  )
  INSERT INTO workspace_users (id, name, email, password_hash, role, advocate_id, password_issued)
  SELECT md5('advocate360:junior-account:' || id)::uuid, name,
    CASE WHEN duplicate=1 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
        AND length(email)<=254 AND email <> 'admin@example.test' AND email NOT LIKE '%@advocate360.test'
        AND NOT EXISTS (SELECT 1 FROM workspace_users u WHERE u.email=numbered.email)
        AND NOT EXISTS (SELECT 1 FROM main_advocate_account m WHERE m.email=numbered.email)
        AND NOT EXISTS (SELECT 1 FROM company_accounts a WHERE a.login=numbered.email)
      THEN email ELSE 'junior-' || id || '@example.test' END,
    '', 'junior', id, false
  FROM numbered
  ON CONFLICT DO NOTHING;

  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workspace_users_staff_roles') THEN
      ALTER TABLE workspace_users ADD CONSTRAINT workspace_users_staff_roles CHECK (role IN ('junior','clerk','individual'));
    END IF;
  END $$;
  CREATE TABLE IF NOT EXISTS case_status_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    status text NOT NULL,
    notes text NOT NULL DEFAULT '',
    recorded_at timestamptz DEFAULT clock_timestamp(),
    initial boolean NOT NULL DEFAULT false
  );
  CREATE INDEX IF NOT EXISTS case_status_history_case_idx ON case_status_history (case_id, id DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS case_status_history_initial_idx ON case_status_history (case_id) WHERE initial;

  CREATE TABLE IF NOT EXISTS case_documents (
    id uuid PRIMARY KEY,
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    name text NOT NULL,
    mime_type text NOT NULL,
    file_data bytea NOT NULL,
    description text,
    analysis_status text NOT NULL DEFAULT 'not_requested'
      CHECK (analysis_status IN ('not_requested', 'processing', 'complete', 'failed')),
    analysis_started_at timestamptz,
    analysis_attempt uuid,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS case_documents_case_idx ON case_documents (case_id, created_at DESC);
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS parent_document_id uuid REFERENCES case_documents(id) ON DELETE CASCADE;
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS version_number integer NOT NULL DEFAULT 1;
  CREATE UNIQUE INDEX IF NOT EXISTS case_documents_version_idx ON case_documents(parent_document_id, version_number);
  CREATE INDEX IF NOT EXISTS case_documents_content_idx ON case_documents(case_id, sha256(file_data));
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS title text;
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS original_name text;
  CREATE OR REPLACE FUNCTION set_case_document_upload_name() RETURNS trigger LANGUAGE plpgsql AS $document_name$
  DECLARE
    case_label text;
    file_extension text;
    file_stem text;
    name_prefix text;
  BEGIN
    IF TG_OP = 'UPDATE' AND NEW.original_name IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT NULLIF(left(btrim(regexp_replace(lower(btrim(details->>'reference')), '[^a-z0-9-]+', '_', 'g'), '_-'), 64), '')
      INTO case_label FROM cases WHERE id = NEW.case_id;
    name_prefix := 'adv_' || COALESCE(case_label, NEW.case_id::text) || '_';
    file_extension := COALESCE(substring(lower(NEW.name) FROM '\\.[a-z0-9]{1,10}$'), '');

    IF TG_OP = 'INSERT' THEN
      NEW.original_name := NEW.name;
      IF left(NEW.original_name, length(name_prefix)) = name_prefix THEN
        NEW.original_name := substring(NEW.original_name FROM length(name_prefix) + 1);
      END IF;
    END IF;

    file_stem := COALESCE(NULLIF(btrim(NEW.title), ''),
      left(NEW.original_name, length(NEW.original_name) - length(file_extension)));
    file_stem := left(btrim(regexp_replace(lower(file_stem), '[^[:alnum:]]+', '_', 'g'), '_'), 110);
    NEW.name := name_prefix || COALESCE(NULLIF(file_stem, ''), 'document') || file_extension;
    RETURN NEW;
  END;
  $document_name$;
  DROP TRIGGER IF EXISTS case_document_upload_name ON case_documents;
  CREATE TRIGGER case_document_upload_name BEFORE INSERT OR UPDATE OF title ON case_documents
    FOR EACH ROW EXECUTE FUNCTION set_case_document_upload_name();
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS review jsonb;
  CREATE TABLE IF NOT EXISTS case_messages (
    id uuid PRIMARY KEY, case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    channel text NOT NULL CHECK (channel IN ('sms','whatsapp','email')),
    body text NOT NULL, status text NOT NULL, recipient text,
    direction text NOT NULL DEFAULT 'outgoing', created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS case_messages_history_idx ON case_messages(case_id, channel, created_at DESC, id DESC);
  CREATE TABLE IF NOT EXISTS case_hearing_reminders (
    id uuid PRIMARY KEY, case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    hearing_at timestamptz NOT NULL, due_at timestamptz NOT NULL, days integer NOT NULL,
    status text NOT NULL DEFAULT 'scheduled', lease_until timestamptz,
    UNIQUE (case_id, hearing_at, days)
  );
  CREATE INDEX IF NOT EXISTS hearing_reminder_due_idx ON case_hearing_reminders(due_at) WHERE status='scheduled';
  ALTER TABLE case_messages ADD COLUMN IF NOT EXISTS whatsapp_web_id text;
  CREATE UNIQUE INDEX IF NOT EXISTS case_messages_whatsapp_web_id_idx ON case_messages(whatsapp_web_id);
  CREATE TABLE IF NOT EXISTS gmail_case_imports (
    mailbox text NOT NULL, message_id text NOT NULL, status text NOT NULL,
    case_id uuid REFERENCES cases(id) ON DELETE SET NULL, checked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mailbox, message_id)
  );
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS review_revision integer NOT NULL DEFAULT 0;
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS review_updated_at timestamptz;
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS uploader_company_id uuid REFERENCES companies(id) ON DELETE SET NULL;
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS uploader_client_id uuid REFERENCES workspace_users(id) ON DELETE SET NULL;

  CREATE TABLE IF NOT EXISTS browser_calls (
    id uuid PRIMARY KEY, token_hash text NOT NULL, name text NOT NULL, phone text NOT NULL,
    status text NOT NULL DEFAULT 'waiting', offer jsonb NOT NULL, answer jsonb,
    created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz, ended_at timestamptz, audio bytea, mime text, transcript text,
    transcript_state text
  );
  CREATE INDEX IF NOT EXISTS browser_calls_queue_idx ON browser_calls (status, created_at DESC);
  CREATE TABLE IF NOT EXISTS case_research_searches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    query text NOT NULL, court_level text NOT NULL, page int NOT NULL,
    result jsonb NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (case_id, query, court_level, page)
  );
  CREATE INDEX IF NOT EXISTS case_research_searches_case_idx ON case_research_searches (case_id, fetched_at DESC);
  CREATE TABLE IF NOT EXISTS case_research_judgments (
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    cnr text NOT NULL, result jsonb NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, cnr)
  );
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS case_id uuid REFERENCES cases(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS browser_calls_case_history_idx ON browser_calls (case_id, created_at DESC, id);
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS recipient_user_id uuid REFERENCES workspace_users(id) ON DELETE SET NULL;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS exotel_status text;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS exotel_sid text;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS exotel_next_check_at timestamptz;
  CREATE UNIQUE INDEX IF NOT EXISTS exotel_calls_sid_idx ON browser_calls (exotel_sid) WHERE exotel_sid IS NOT NULL;
  CREATE INDEX IF NOT EXISTS exotel_calls_pending_idx ON browser_calls (exotel_next_check_at) WHERE exotel_next_check_at IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS exotel_one_pending_case_idx ON browser_calls (case_id)
    WHERE exotel_status IN ('starting','queued','in-progress','unconfirmed');
  CREATE INDEX IF NOT EXISTS browser_calls_recipient_idx ON browser_calls (recipient_user_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS browser_calls_one_active_recipient_idx ON browser_calls (recipient_user_id)
    WHERE recipient_user_id IS NOT NULL AND status='accepted';
  CREATE TABLE IF NOT EXISTS call_staff_presence (
    user_id uuid PRIMARY KEY REFERENCES workspace_users(id) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL
  );
  ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS browser_call_id uuid REFERENCES browser_calls(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS case_documents_browser_call_idx ON case_documents (browser_call_id) WHERE browser_call_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS call_admin_presence (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    seen_at timestamptz NOT NULL
  );
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS cloud_consent boolean NOT NULL DEFAULT false;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS staff_outgoing boolean NOT NULL DEFAULT false;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS caller_staff_id uuid REFERENCES workspace_users(id) ON DELETE CASCADE;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS recording_consent boolean NOT NULL DEFAULT false;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS participant_client_id uuid REFERENCES workspace_users(id) ON DELETE SET NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS browser_calls_one_outgoing_case
    ON browser_calls(case_id) WHERE staff_outgoing AND status IN ('waiting','accepted');
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS transcript_language text;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS transcript_started_at timestamptz;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS summary text;
  ALTER TABLE browser_calls ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
  CREATE TABLE IF NOT EXISTS call_ringtones (
    id uuid PRIMARY KEY, name text NOT NULL, mime text NOT NULL, audio bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS call_ringtone_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    selection text NOT NULL
  );

  INSERT INTO cases (id, court_id, details, created_at)
  SELECT md5('advocate360:demo-case:' || reference)::uuid, court_id,
    details || jsonb_build_object('reference', reference), created_at
  FROM demo_cases
  WHERE NOT EXISTS (SELECT 1 FROM cases WHERE cases.details->>'reference' = demo_cases.reference)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO case_status_history (case_id, status, notes, recorded_at, initial)
  SELECT id, COALESCE(NULLIF(details->>'status', ''), 'Registered'),
    CASE WHEN NULLIF(details->>'status', '') IS NULL THEN 'Case registered.' ELSE 'Starting status on record.' END,
    created_at, true
  FROM cases
  ON CONFLICT (case_id) WHERE initial DO NOTHING;
`)
  .then(() => console.log('Workspace database ready.'))
  .catch((error) => {
    console.error('Workspace migration failed:', error.code ?? error.name, error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
