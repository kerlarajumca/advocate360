const templateIds = new Set(['plaint', 'written-statement', 'interim', 'affidavit', 'appeal', 'execution', 'index']);
const paperSizes = new Set(['a4', 'letter', 'legal', 'a5']);

function templateController(model) {
  return {
    async get(request, response) {
      if (!templateIds.has(request.params.id)) return response.sendStatus(404);
      return response.json(await model.find(request.params.id));
    },
    async save(request, response) {
      if (!templateIds.has(request.params.id)) return response.sendStatus(404);
      const { document, paperSize, revision } = request.body ?? {};
      if (document?.type !== 'doc' || !paperSizes.has(paperSize) || !Number.isSafeInteger(revision) || revision < 0) {
        return response.status(400).json({ error: 'Invalid template document or paper size.' });
      }
      const record = await model.save(request.params.id, document, paperSize, revision);
      if (!record) return response.status(409).json({ error: 'This template changed in another session. Reopen it to load the latest version.' });
      return response.json(record);
    },
    error(error, _request, response, _next) {
      if (error.status === 413) return response.status(413).json({ error: 'This template is too large to save. Remove or resize an image and try again.' });
      if (error.status === 400) return response.status(400).json({ error: 'Invalid template document.' });
      console.error('Template database operation failed:', error.code ?? error.name);
      return response.status(503).json({ error: 'The template database is unavailable.' });
    },
  };
}

module.exports = { templateController };
