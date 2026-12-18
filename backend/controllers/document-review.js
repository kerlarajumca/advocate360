const { documentReviewModel } = require('../models/document-review');

function validMark(mark) {
  return mark && typeof mark.id === 'string' && mark.id.length <= 80
    && Number.isInteger(mark.page) && mark.page > 0
    && ['circle', 'highlight'].includes(mark.kind)
    && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(mark[key]) && mark[key] >= 0 && mark[key] <= 1)
    && mark.x + mark.width <= 1.000001 && mark.y + mark.height <= 1.000001
    && mark.width > 0 && mark.height > 0
    && typeof mark.note === 'string' && mark.note.length <= 2000
    && typeof mark.resolved === 'boolean'
    && (mark.color === undefined || ['red', 'blue', 'green', 'purple', 'yellow'].includes(mark.color));
}

function documentReview(pool) {
  const model = documentReviewModel(pool);
  function scope(request) {
    const { caseId, id } = request.params;
    const reader = request.caseReader;
    return [id, caseId, !reader, reader?.advocateId ?? null, reader?.role === 'clerk' ? reader.userId : null];
  }
  return {
    async read(request, response) {
      response.set('Cache-Control', 'no-store');
      const record = await model.read(scope(request));
      return record ? response.json(record) : response.sendStatus(404);
    },
    async save(request, response) {
      response.set('Cache-Control', 'no-store');
      const { revision, text, marks } = request.body ?? {};
      if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647
        || text?.type !== 'doc' || !Array.isArray(text.content)
        || !Array.isArray(marks) || marks.length > 300 || !marks.every(validMark)
        || new Set(marks.map((mark) => mark.id)).size !== marks.length) {
        return response.status(400).json({ error: 'The review contains invalid content or marks.' });
      }
      const keys = scope(request);
      const record = await model.save(keys, revision, { text, marks });
      if (record) return response.json(record);
      if (!await model.read(keys)) return response.sendStatus(404);
      return response.status(409).json({ error: 'Someone else saved changes. Copy any unsaved edits you want to keep, then reopen this review for the latest version.' });
    },
  };
}

module.exports = { documentReview };
