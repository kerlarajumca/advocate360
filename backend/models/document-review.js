const scope = `d.id=$1 AND d.case_id=$2 AND c.id=d.case_id
  AND ($3::boolean OR c.advocate_id=$4 OR c.clerk_id=$5)`;
const fields = 'd.review, d.review_revision AS revision, d.review_updated_at AS "updatedAt"';

function documentReviewModel(pool) {
  return {
    async read(keys) {
      const { rows } = await pool.query(
        `SELECT ${fields} FROM case_documents d JOIN cases c ON c.id=d.case_id WHERE ${scope}`, keys);
      return rows[0];
    },
    async save(keys, revision, review) {
      const { rows } = await pool.query(
        `UPDATE case_documents d
         SET review=$7, review_revision=d.review_revision+1, review_updated_at=now()
         FROM cases c WHERE ${scope} AND d.review_revision=$6 RETURNING ${fields}`,
        [...keys, revision, review]);
      return rows[0];
    },
  };
}

module.exports = { documentReviewModel };
