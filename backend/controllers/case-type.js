function caseTypeController(model) {
  return {
    async list(_request, response) {
      response.json({ entries: await model.list() });
    },

    async save(request, response) {
      const { id } = request.params;
      const { name, category, code, example = '' } = request.body ?? {};
      const fields = [[name, 160], [category, 100], [code, 30], [example, 500]];
      if (fields.some(([value, limit], index) => typeof value !== 'string' || value.trim().length > limit || (index < 3 && !value.trim()))) {
        return response.status(400).json({ error: 'Enter a category, case type, and common code within the field limits.' });
      }
      const record = await model.save(id, name.trim(), category.trim(), code.trim(), example.trim());
      if (!record) return response.status(404).json({ error: 'Case type could not be found.' });
      return response.status(id ? 200 : 201).json(record);
    },

    async remove(request, response) {
      if (!(await model.remove(request.params.id))) return response.status(404).json({ error: 'Case type could not be found.' });
      return response.sendStatus(204);
    },

    error(error, _request, response, _next) {
      if (error.code === '23503') return response.status(409).json({ error: 'This case type has templates and cannot be deleted.' });
      if (error.code === '23505') return response.status(409).json({ error: 'That common code is already registered.' });
      if (error.code === '22P02' || error.status === 400) return response.status(400).json({ error: 'Invalid case type details.' });
      if (error.status === 413) return response.status(413).json({ error: 'Case type details are too long.' });
      console.error('Case type operation failed:', error.code ?? error.name);
      return response.status(503).json({ error: 'The PostgreSQL case type register is unavailable.' });
    },
  };
}

module.exports = { caseTypeController };
