const { Pool } = require('pg');

const pool = new Pool({ connectionTimeoutMillis: 3000 });
pool.on('error', (error) => console.error('PostgreSQL idle connection error:', error.code ?? error.name));

module.exports = pool;
