function checkDatabase(pool) {
  return pool.query('SELECT 1');
}

module.exports = { checkDatabase };
