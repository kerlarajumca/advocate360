function caseResearchModel(pool) {
  const metadata = `id, query, court_level AS "courtLevel", page, fetched_at AS "fetchedAt"`;
  return {
    async list(caseId) {
      const { rows } = await pool.query(`SELECT ${metadata} FROM case_research_searches
        WHERE case_id=$1 ORDER BY fetched_at DESC, id LIMIT 50`, [caseId]);
      return rows;
    },
    async search(caseId, id) {
      const { rows: [record] } = await pool.query(`SELECT ${metadata}, result FROM case_research_searches
        WHERE case_id=$1 AND id=$2`, [caseId, id]);
      return record;
    },
    async saveSearch(caseId, { query, courtLevel = '', page, result }) {
      const { rows: [record] } = await pool.query(`
        INSERT INTO case_research_searches (case_id,query,court_level,page,result) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (case_id,query,court_level,page) DO UPDATE SET result=EXCLUDED.result, fetched_at=now()
        RETURNING ${metadata}`, [caseId, query, courtLevel, page, result]);
      return record;
    },
    async judgments(caseId, cnr) {
      const { rows: [record] } = await pool.query('SELECT result FROM case_research_judgments WHERE case_id=$1 AND cnr=$2', [caseId, cnr]);
      return record?.result;
    },
    async saveJudgments(caseId, cnr, result) {
      await pool.query(`INSERT INTO case_research_judgments (case_id,cnr,result) VALUES ($1,$2,$3)
        ON CONFLICT (case_id,cnr) DO UPDATE SET result=EXCLUDED.result, fetched_at=now()`, [caseId, cnr, result]);
    },
  };
}

module.exports = { caseResearchModel };
