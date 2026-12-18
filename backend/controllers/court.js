function courtController(model) {
  return {
    async list(_request, response) {
      response.json(await model.list());
    },

    async save(request, response) {
      const { id } = request.params;
      const body = request.body ?? {};
      const limits = { name: 160, type: 100, jurisdiction: 160, address: 500, contactName: 160, phone: 40, email: 254 };
      const fields = Object.fromEntries(Object.entries(limits).map(([key, limit]) => {
        const value = body[key];
        return [key, typeof value === 'string' && value.trim().length <= limit ? value.trim() : null];
      }));
      const { name, type, ...details } = fields;
      if (!name || !type || Object.values(details).includes(null)) {
        return response.status(400).json({ error: 'Enter a court name and type and check the remaining fields.' });
      }

      const record = await model.save(id, name, type, details);
      if (!record) return response.status(404).json({ error: 'Court could not be found.' });
      return response.status(id ? 200 : 201).json(record);
    },

    async remove(request, response) {
      if (!(await model.remove(request.params.id))) return response.status(404).json({ error: 'Court could not be found.' });
      return response.sendStatus(204);
    },

    error(error, _request, response, _next) {
      if (error.code === '23503') return response.status(400).json({ error: 'Select a court type from the register.' });
      if (error.code === '22P02') return response.status(400).json({ error: 'Invalid court record.' });
      if (error.status === 400 || error.status === 413) return response.status(error.status).json({ error: 'Invalid court details.' });
      console.error('Court register operation failed:', error.code ?? error.name);
      return response.status(503).json({ error: 'The PostgreSQL court register is unavailable.' });
    },
  };
}

module.exports = { courtController };
