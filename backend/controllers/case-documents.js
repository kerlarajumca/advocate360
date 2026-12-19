const { TextDecoder } = require('node:util');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fileTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const mediaTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm' };

function looksLikeFile(extension, data) {
  if (extension === 'mp3') return data.length >= 4 && (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224));
  if (extension === 'wav') return data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE';
  if (extension === 'm4a' || extension === 'mp4') return data.length >= 12 && data.toString('ascii', 4, 8) === 'ftyp';
  if (extension === 'ogg') return data.toString('ascii', 0, 4) === 'OggS';
  if (extension === 'webm') return data.subarray(0, 4).toString('hex') === '1a45dfa3';
  if (extension === 'pdf') return data.subarray(0, 5).toString() === '%PDF-';
  if (extension === 'docx') return data.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]));
  if (extension === 'png') return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === 'jpg' || extension === 'jpeg') return data.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (extension === 'webp') return data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP';
  try {
    return !data.includes(0) && Boolean(new TextDecoder('utf-8', { fatal: true }).decode(data).trim());
  } catch {
    return false;
  }
}

function readUpload(request, allowMedia = false) {
  const name = typeof request.query.name === 'string' ? request.query.name.trim() : '';
  const extension = name.split('.').pop()?.toLowerCase();
  const mimeType = Object.hasOwn(fileTypes, extension) ? fileTypes[extension]
    : allowMedia && Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension] : null;
  const data = request.body;
  if (!name.includes('.') || name.length > 200 || /[\\/\x00-\x1f\x7f]/.test(name)
      || !mimeType || !Buffer.isBuffer(data) || !data.length || !looksLikeFile(extension, data)) return null;
  return { name, mimeType, data };
}

function caseDocumentController(model, analyzer) {
  const duplicateError = (response) => response.status(409).json({ error: 'This case already contains a document with the same content.' });
  async function analyze(caseId, id, file, attempt) {
    let analysis = null;
    try {
      analysis = await analyzer.describe(file);
    } catch (error) {
      console.error('Case document analysis failed:', error.name, error.message);
    }
    try {
      await model.finish(caseId, id, attempt, analysis);
    } catch (error) {
      console.error('Case document analysis could not be saved:', error.code ?? error.name);
    }
  }
  async function startAnalysis(caseId, id, response) {
    if (!analyzer.available) return response.status(503).json({ error: 'AI document analysis is not configured.' });
    const file = await model.claim(caseId, id);
    if (!file) return response.status(409).json({ error: 'This document is unavailable for analysis or already has an analysis.' });
    void analyze(caseId, id, file, file.attempt);
    return response.status(202).end();
  }
  function sendFile(response, file) {
    if (!file) return response.status(404).json({ error: 'Document could not be found.' });
    return response.attachment(file.name).set('X-Content-Type-Options', 'nosniff').type(file.mimeType).send(file.data);
  }

  return {
    validate(request, response, next) {
      if (!uuid.test(request.params.caseId) || (request.params.id && !uuid.test(request.params.id))) {
        return response.status(400).json({ error: 'Invalid case or document.' });
      }
      return next();
    },
    async list(request, response) {
      return response.json({ entries: await model.list(request.params.caseId), analysisAvailable: analyzer.available && !request.caseReader,
        duplicateCheckAvailable: analyzer.available });
    },
    async upload(request, response) {
      const { caseId } = request.params;
      const file = readUpload(request);
      if (!file) {
        return response.status(400).json({ error: 'Choose a valid PDF, DOCX, TXT, PNG, JPEG, or WebP file.' });
      }
      const { name, mimeType, data } = file;
      if (await model.hasContent(caseId, data)) return duplicateError(response);
      if (request.query.compare === 'true') {
        if (!analyzer.available || data.length > 5242880 || !(mimeType === 'application/pdf' || mimeType.startsWith('image/'))) {
          return response.status(400).json({ error: 'AI comparison requires a PDF or image up to 5 MB and configured OpenAI access.' });
        }
        try {
          const candidates = await model.comparisonFiles(caseId, mimeType);
          const matches = await Promise.all(candidates.map((candidate) => analyzer.isDuplicate(file, candidate)));
          if (matches.includes(true)) return duplicateError(response);
        } catch {
          return response.status(502).json({ error: 'AI comparison could not finish. Retry the upload or clear the AI comparison option.' });
        }
      }
      const runAnalysis = analyzer.available && !request.caseReader && request.query.analyze === 'true';
      const { record, attempt, duplicate } = await model.withUpload(caseId, data,
        (locked) => locked.create(caseId, name, mimeType, data, runAnalysis, request.caseReader));
      if (duplicate) return duplicateError(response);
      if (!record) return response.status(404).json({ error: 'Case could not be found.' });
      if (attempt) void analyze(caseId, record.id, { name, mimeType, data }, attempt);
      return response.status(201).json(record);
    },
    async download(request, response) {
      const file = await model.file(request.params.caseId, request.params.id);
      return sendFile(response, file);
    },
    async translate(request, response) {
      const language = request.body?.language;
      const original = request.body?.original === true;
      if (!original && (typeof language !== 'string' || language.length > 60 || !/^[\p{L}][\p{L}\p{M} ()-]+$/u.test(language))) {
        return response.status(400).json({ error: 'Choose a valid target language.' });
      }
      if (!analyzer.available) return response.status(503).json({ error: 'Document translation requires configured OpenAI access.' });
      if (request.body?.consent !== true) return response.status(400).json({ error: 'Confirm sending the document to OpenAI.' });
      const file = await model.file(request.params.caseId, request.params.id);
      if (!file) return response.sendStatus(404);
      if (!/^(application\/(pdf|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)|text\/plain|image\/(png|jpeg|webp))$/.test(file.mimeType)
        || file.data.length > 10 * 1024 * 1024) return response.status(400).json({ error: 'Use a PDF, DOCX, TXT, PNG, JPEG, or WebP file up to 10 MB.' });
      try {
        return response.json({ translation: await analyzer.translate(file, language, original) });
      } catch {
        return response.status(502).json({ error: original
          ? 'The original text could not be extracted. For long documents, try a smaller file.'
          : 'The translation could not be completed. For long documents, try a smaller file.' });
      }
    },
    async versions(request, response) {
      response.set('Cache-Control', 'no-store');
      return response.json({ entries: await model.versions(request.params.caseId, request.params.id) });
    },
    async addVersion(request, response) {
      const { caseId, id } = request.params;
      const file = readUpload(request);
      const base = request.query.base;
      if (!file || typeof base !== 'string' || !uuid.test(base)) return response.status(400).json({ error: 'Choose a valid revised file and current version.' });
      const result = await model.withUpload(caseId, file.data, async (locked) => ({
        record: await locked.addVersion(caseId, id, base, file, request.caseReader),
      }));
      if (result.duplicate) return duplicateError(response);
      if (!result.record) return response.status(409).json({ error: 'The current version changed or is unavailable. Reopen the document and try again.' });
      return response.status(201).json(result.record);
    },
    async clientList(request, response) {
      const entries = await model.clientList(request.params.caseId, request.companyId, request.individualId);
      return entries === null ? response.sendStatus(404) : response.json({ entries, analysisAvailable: false });
    },
    async clientUpload(request, response) {
      const file = readUpload(request);
      if (!file) return response.status(400).json({ error: 'Choose a valid PDF, DOCX, TXT, PNG, JPEG, or WebP file.' });
      const { record, duplicate } = await model.withUpload(request.params.caseId, file.data, async (locked) => ({
        record: await locked.clientCreate(request.params.caseId, request.companyId, request.individualId, file),
      }), { companyId: request.companyId, individualId: request.individualId });
      if (duplicate) return duplicateError(response);
      return record ? response.status(201).json(record) : response.sendStatus(404);
    },
    async clientDownload(request, response) {
      return sendFile(response, await model.clientFile(request.params.caseId, request.companyId, request.individualId, request.params.id));
    },
    async remove(request, response) {
      const { caseId, id } = request.params;
      if (!(await model.remove(caseId, id))) return response.status(404).json({ error: 'Document could not be found.' });
      return response.sendStatus(204);
    },
    async analyze(request, response) {
      return startAnalysis(request.params.caseId, request.params.id, response);
    },
    startAnalysis,
    error(error, _request, response, _next) {
      if (error.status === 413) return response.status(413).json({ error: 'The maximum document size is 10 MB.' });
      if (error.status === 400) return response.status(400).json({ error: 'The document upload is invalid.' });
      console.error('Case document operation failed:', error.code ?? error.name);
      return response.status(503).json({ error: 'The case document service is unavailable.' });
    },
  };
}

module.exports = { caseDocumentController, readUpload };
