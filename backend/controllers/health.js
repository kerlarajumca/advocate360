function healthController(checkDatabase) {
  return async (_request, response) => {
    try {
      await checkDatabase();
      response.json({ status: 'ok' });
    } catch (error) {
      console.error('PostgreSQL health check failed:', error.code ?? error.name);
      response.status(503).json({ status: 'unavailable' });
    }
  };
}

module.exports = { healthController };
