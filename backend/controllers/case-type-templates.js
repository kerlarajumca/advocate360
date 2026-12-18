const { readUpload } = require('./case-documents');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function caseTypeTemplateController(model, analyzer) {
  async function generate(id, attempt, file, caseType) {
    let body = null;
    let failure = null;
    try {
      body = await analyzer.generateTemplate(file, caseType);
    } catch (error) {
      failure = ['credit_balance_exhausted', 'insufficient_quota'].includes(error.code)
        ? 'OpenAI API credits are exhausted. Restore the API balance before retrying.'
        : 'OpenAI could not generate a template from this file. Try again or upload a different source.';
      console.error('Case type template generation failed:', error.name, error.message);
    }
    try {
      await model.finish(id, attempt, body, failure);
    } catch (error) {
      console.error('Case type template generation could not be saved:', error.code ?? error.name);
    }
  }

  return {
    validate(request, response, next) {
      if (!uuid.test(request.params.caseTypeId) || (request.params.id && !uuid.test(request.params.id))) {
        return response.status(400).json({ error: 'Invalid case type or template.' });
      }
      return next();
    },
    async list(request, response) {
      return response.json({ entries: await model.list(request.params.caseTypeId), analysisAvailable: analyzer.available });
    },
    async upload(request, response) {
      if (!analyzer.available) return response.status(503).json({ error: 'OpenAI template generation is unavailable.' });
      const file = readUpload(request);
      if (!file || request.query.analyze !== 'true') {
        return response.status(400).json({ error: 'Choose a supported file and confirm it can be sent to OpenAI.' });
      }
      const created = await model.create(request.params.caseTypeId, file);
      if (!created) return response.status(404).json({ error: 'Case type could not be found.' });
      void generate(created.record.id, created.attempt, file, created.caseType);
      return response.status(201).json(created.record);
    },
    async retry(request, response) {
      if (!analyzer.available) return response.status(503).json({ error: 'OpenAI template generation is unavailable.' });
      const { caseTypeId, id } = request.params;
      const file = await model.retry(caseTypeId, id);
      if (!file) return response.status(409).json({ error: 'This template cannot be retried right now.' });
      void generate(id, file.attempt, file, file.caseType);
      return response.status(202).end();
    },
    async save(request, response) {
      const { title, body } = request.body ?? {};
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 160
        || typeof body !== 'string' || !body.trim() || body.length > 50000) {
        return response.status(400).json({ error: 'Enter a template title and body within the field limits.' });
      }
      const record = await model.save(request.params.caseTypeId, request.params.id, title.trim(), body.trim());
      if (!record) return response.status(404).json({ error: 'Template could not be found or is still generating.' });
      return response.json(record);
    },
    error(error, _request, response, _next) {
      if (error.status === 413) return response.status(413).json({ error: 'The selected file or template is too large.' });
      if (error.status === 400) return response.status(400).json({ error: 'Invalid template request.' });
      console.error('Case type template operation failed:', error.code ?? error.name);
      return response.status(503).json({ error: 'Case type templates are unavailable.' });
    },
  };
}

module.exports = { caseTypeTemplateController };
