const { randomUUID } = require('node:crypto');

const clerkColumns = 'clerk_id AS "clerkId", (SELECT name FROM workspace_users WHERE id=clerk_id) AS clerk';
const columns = 'id, court_id AS "courtId", advocate_id AS "advocateId", company_id AS "companyId", (SELECT details->>\'name\' FROM companies WHERE companies.id = company_id) AS company, details, created_at AS "createdAt", ' + clerkColumns;
const format = ({ details, ...record }) => ({ ...details, ...record });

function caseModel(pool) {
  return {
    async list(reader) {
      if (reader) {
        const { rows } = await pool.query(`SELECT ${columns} FROM cases
          WHERE advocate_id=$1 OR clerk_id=$2
          ORDER BY created_at DESC NULLS LAST, id`, [reader.advocateId, reader.role === 'clerk' ? reader.userId : null]);
        return rows.map(format);
      }
      const { rows } = await pool.query(`
        SELECT ${columns} FROM cases ORDER BY created_at DESC NULLS LAST, id
      `);
      return rows.map(format);
    },
    async listDemo() {
      const { rows } = await pool.query(`
        SELECT reference AS id, reference, court_id AS "courtId", details, created_at AS "createdAt"
        FROM demo_cases ORDER BY created_at DESC
      `);
      return rows.map(format);
    },
    async companyCases(companyId, individualId = null) {
      const { rows } = await pool.query(`
        SELECT id, details->>'title' AS title, details->>'reference' AS reference,
          details->>'status' AS status, details->>'court' AS court,
          details->>'nextHearing' AS "nextHearing", details->>'advocate' AS advocate,
          details->>'practiceArea' AS matter, details->>'nature' AS nature, details->>'client' AS client,
          details->>'opposingParty' AS "opposingParty", details->>'number' AS "courtNumber",
          details->>'type' AS "caseType", details->>'state' AS state, details->>'district' AS district,
          details->>'courtType' AS "courtType", details->>'claimAmount' AS "claimAmount", created_at AS "createdAt"
        FROM cases WHERE company_id = $1 OR (company_id IS NULL AND EXISTS
          (SELECT 1 FROM workspace_user_cases WHERE user_id=$2 AND case_id=cases.id))
        ORDER BY created_at DESC NULLS LAST, id
      `, [companyId, individualId]);
      return rows;
    },
    async create(courtId, details, advocateId, companyId) {
      const { rows } = await pool.query(`
        WITH registered AS (
          INSERT INTO cases (id, court_id, advocate_id, company_id, details)
          SELECT $1, courts.id, advocate.id, company.id, $3::jsonb || jsonb_build_object(
            'court', courts.name, 'courtType', courts.court_type, 'advocate', COALESCE(advocate.details->>'name', ''))
          FROM courts LEFT JOIN advocates AS advocate ON advocate.id = $4
          LEFT JOIN companies AS company ON company.id = $5
          WHERE courts.id = $2 AND ($4::uuid IS NULL OR advocate.id IS NOT NULL)
            AND ($5::uuid IS NULL OR company.id IS NOT NULL) RETURNING *
        ), history AS (
          INSERT INTO case_status_history (case_id, status, notes, recorded_at, initial)
          SELECT id, COALESCE(NULLIF(details->>'status', ''), 'Registered'), 'Case registered.', created_at, true
          FROM registered
        )
        SELECT ${columns} FROM registered
      `, [randomUUID(), courtId, details, advocateId, companyId]);
      return rows[0] && format(rows[0]);
    },
    async update(id, courtId, details, companyId, reader) {
      const { rows } = await pool.query(`
        UPDATE cases SET court_id = $2,
          company_id = CASE WHEN $5::boolean THEN company.id ELSE cases.company_id END,
          details = cases.details || $3::jsonb ||
          CASE WHEN court.id IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('court', court.name, 'courtType', court.court_type)
          END
        FROM (SELECT $2::uuid AS id) AS selected
        LEFT JOIN courts AS court ON court.id = selected.id
        LEFT JOIN companies AS company ON company.id = $4
        WHERE cases.id = $1 AND (cases.court_id IS NOT DISTINCT FROM selected.id OR court.id IS NOT NULL)
          AND ($4::uuid IS NULL OR company.id IS NOT NULL)
          AND ($5::boolean OR cases.advocate_id=$6 OR cases.clerk_id=$7)
        RETURNING cases.id, cases.court_id AS "courtId", cases.advocate_id AS "advocateId",
          cases.company_id AS "companyId",
          (SELECT details->>'name' FROM companies WHERE id=cases.company_id) AS company,
          cases.details, cases.created_at AS "createdAt", ${clerkColumns}
      `, [id, courtId, details, companyId, !reader, reader?.advocateId ?? null, reader?.role === 'clerk' ? reader.userId : null]);
      return rows[0] && format(rows[0]);
    },
    async assignAdvocate(id, advocateId) {
      const { rows } = await pool.query(`
        UPDATE cases SET advocate_id = selected.id,
          details = jsonb_set(cases.details, '{advocate}', to_jsonb(COALESCE(advocate.details->>'name', '')))
        FROM (SELECT $2::uuid AS id) AS selected
        LEFT JOIN advocates AS advocate ON advocate.id = selected.id
        WHERE cases.id = $1 AND (selected.id IS NULL OR advocate.id IS NOT NULL)
        RETURNING cases.id, cases.court_id AS "courtId", cases.advocate_id AS "advocateId", cases.company_id AS "companyId",
          (SELECT details->>'name' FROM companies WHERE id = cases.company_id) AS company, cases.details, cases.created_at AS "createdAt", ${clerkColumns}
      `, [id, advocateId]);
      return rows[0] && format(rows[0]);
    },
    async assignClerk(id, clerkId) {
      const { rows } = await pool.query(`
        UPDATE cases SET clerk_id=$2 WHERE id=$1 AND ($2::uuid IS NULL OR EXISTS (
          SELECT 1 FROM workspace_users WHERE id=$2 AND role='clerk' AND enabled
        )) RETURNING ${columns}
      `, [id, clerkId]);
      return rows[0] && format(rows[0]);
    },
    async history(id) {
      const { rows } = await pool.query(`
        SELECT id, status, notes, recorded_at AS "recordedAt"
        FROM case_status_history WHERE case_id = $1 ORDER BY id DESC
      `, [id]);
      return rows;
    },
    async clientHistory(id, companyId, individualId) {
      const { rows } = await pool.query(`
        SELECT h.id, h.status, h.recorded_at AS "recordedAt"
        FROM cases c LEFT JOIN case_status_history h ON h.case_id=c.id
        WHERE c.id=$1 AND (c.company_id=$2 OR (c.company_id IS NULL AND EXISTS (
          SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$3
        )))
        ORDER BY h.id DESC`, [id, companyId, individualId]);
      return rows.length ? rows.filter((row) => row.id !== null) : null;
    },
    async updateStatus(id, status, notes, reader) {
      const { rows } = await pool.query(`
        WITH updated AS (
          UPDATE cases SET details = jsonb_set(details, '{status}', to_jsonb($2::text))
          WHERE id=$1 AND ($4::boolean OR advocate_id=$5 OR clerk_id=$6) RETURNING *
        ), history AS (
          INSERT INTO case_status_history (case_id, status, notes)
          SELECT id, $2, $3 FROM updated
        )
        SELECT ${columns} FROM updated
      `, [id, status, notes, !reader, reader?.advocateId ?? null, reader?.role === 'clerk' ? reader.userId : null]);
      return rows[0] && format(rows[0]);
    },
    async importLegacy(id, courtId, details, createdAt) {
      await pool.query(`WITH imported AS (
        INSERT INTO legacy_imports (resource, id) VALUES ('cases', $1)
        ON CONFLICT DO NOTHING RETURNING id
      ), registered AS (
        INSERT INTO cases (id, court_id, company_id, details, created_at)
        SELECT id, $2, (SELECT id FROM companies WHERE id::text = $3::jsonb->>'companyId'), $3::jsonb, $4 FROM imported
        WHERE NOT EXISTS (SELECT 1 FROM demo_cases WHERE reference = $3::jsonb->>'reference')
        ON CONFLICT DO NOTHING RETURNING *
      )
      INSERT INTO case_status_history (case_id, status, notes, recorded_at, initial)
      SELECT id, COALESCE(NULLIF(details->>'status', ''), 'Registered'), 'Starting status on record.', created_at, true
      FROM registered`, [id, courtId, details, createdAt]);
    },
  };
}

module.exports = { caseModel };
