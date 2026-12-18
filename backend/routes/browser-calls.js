const { Router, json, raw } = require('express');
const { createHash, randomBytes } = require('node:crypto');
const { browserCallModel } = require('../models/browser-calls');
const { outgoingBrowserCalls } = require('../models/outgoing-browser-calls');
const { caseDocumentModel } = require('../models/case-documents');
const { readUpload, caseDocumentController } = require('../controllers/case-documents');
const { documentAnalysis } = require('../services/document-analysis');
const { callAI } = require('../services/browser-call-transcription');
const { recordingProcessor } = require('../services/call-recording-processor');
const { turnConfiguration } = require('../services/turn');

function browserCallRoutes(pool, requireCallStaff, requireCallClient, requireCallParticipant, requireCaseReader) {
  const router = Router();
  const model = browserCallModel(pool);
  const outgoing = outgoingBrowserCalls(pool);
  const documents = caseDocumentModel(pool);
  const document = caseDocumentController(documents, documentAnalysis());
  const ai = callAI();
  const startTranscription = recordingProcessor(model, ai);
  const turns = turnConfiguration();
  const parse = json({ limit: '64kb' });
  const ids = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validSdp = (value, type) => value?.type === type && typeof value.sdp === 'string' && value.sdp.startsWith('v=0') && value.sdp.length < 60000;
  const token = (request) => /^Bearer ([0-9a-f]{64})$/.exec(request.get('Authorization') || '')?.[1];
  const recentRequests = new Map();
  let windowStart = Date.now();

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.param('id', (_request, response, next, id) => ids.test(id) ? next() : response.sendStatus(400));
  router.get('/ice-servers', requireCallParticipant, (request, response) => {
    try {
      return response.json(turns.credentials(request.callParticipantId));
    } catch (error) {
      return response.status(503).json({ error: error.message });
    }
  });

  async function createCall(request, response) {
    if (Date.now() - windowStart > 60000) {
      recentRequests.clear();
      windowStart = Date.now();
    }
    const count = (recentRequests.get(request.ip) ?? 0) + 1;
    recentRequests.set(request.ip, count);
    if (count > 12) return response.status(429).json({ error: 'Too many call requests. Wait a minute and try again.' });
    const { recipientId, offer, consent, cloudConsent } = request.body ?? {};
    if (consent !== true || !validSdp(offer, 'offer') || typeof recipientId !== 'string' || !ids.test(recipientId)) {
      return response.status(400).json({ error: 'Select a case contact and agree to recording before calling.' });
    }
    const call = await model.create(request.companyId, request.individualId, request.params.caseId, recipientId, offer, cloudConsent === true);
    return call ? response.status(201).json(call) : response.status(409).json({ error: 'This case contact is no longer available. Check their status and try again.' });
  }
  router.param('caseId', (_request, response, next, id) => ids.test(id) ? next() : response.sendStatus(400));
  router.post('/outgoing/cases/:caseId', requireCaseReader, parse, async (request, response) => {
    const { offer, recording, cloudConsent } = request.body ?? {};
    if (!validSdp(offer, 'offer')) return response.sendStatus(400);
    const call = await outgoing.create(request.params.caseId, request.caseReader, offer, recording, cloudConsent);
    return call ? response.status(201).json(call) : response.status(409).json({ error: 'A call is already open or this case has no available client account.' });
  });
  router.get('/outgoing/:id', requireCaseReader, async (request, response) => {
    const call = await outgoing.staff(request.params.id, request.caseReader);
    return call ? response.json(call) : response.sendStatus(404);
  });
  router.post('/outgoing/:id/end', requireCaseReader, async (request, response) => {
    const call = await outgoing.staff(request.params.id, request.caseReader, true);
    return response.sendStatus(call ? 204 : 404);
  });
  router.put('/outgoing/:id/audio', requireCaseReader, raw({ type: 'application/octet-stream', limit: '32mb' }), async (request, response) => {
    const call = await outgoing.staff(request.params.id, request.caseReader);
    if (!call?.recordingConsent) return response.sendStatus(403);
    const audio = request.body;
    const format = request.query.format;
    const expected = format === 'webm' ? '1a45dfa3' : format === 'ogg' ? '4f676753' : '';
    if (!expected || !Buffer.isBuffer(audio) || audio.length < 16 || audio.subarray(0, 4).toString('hex') !== expected) return response.sendStatus(400);
    const id = request.params.id;
    if (!(await model.storeAudio(id, audio, 'audio/' + format))) return response.sendStatus(409);
    await startTranscription(id);
    return response.sendStatus(204);
  });
  router.get('/incoming', requireCallClient, async (request, response) => response.json({
    entries: await outgoing.incoming(request.companyId, request.individualId),
  }));
  router.post('/incoming/:id/decision', requireCallClient, parse, async (request, response) => {
    const { action, answer, recording, cloudConsent } = request.body ?? {};
    if (!['accepted','declined'].includes(action) || (action === 'accepted' && !validSdp(answer, 'answer'))) return response.sendStatus(400);
    const access = randomBytes(32).toString('hex');
    const call = await outgoing.client(request.companyId, request.individualId, request.params.id,
      createHash('sha256').update(access).digest('hex'), action, action === 'accepted' ? answer : null, recording, cloudConsent);
    return call ? response.json({ ...call, token: access }) : response.sendStatus(409);
  });
  router.get('/incoming/:id', requireCallClient, async (request, response) => {
    const access = token(request);
    const call = access && await outgoing.client(request.companyId, request.individualId, request.params.id,
      createHash('sha256').update(access).digest('hex'));
    return call ? response.json(call) : response.sendStatus(404);
  });
  router.post('/incoming/:id/end', requireCallClient, async (request, response) => {
    const access = token(request);
    if (!access) return response.sendStatus(403);
    await outgoing.client(request.companyId, request.individualId, request.params.id,
      createHash('sha256').update(access).digest('hex'), 'ended');
    return response.sendStatus(204);
  });
  router.post('/client/cases/:caseId', requireCallClient, parse, createCall);
  router.get('/client/contacts', requireCallClient, async (request, response) => {
    return response.json({ entries: await model.contacts(request.companyId, request.individualId) });
  });
  router.get('/client/:id', async (request, response) => {
    const access = token(request);
    const entry = access && await model.client(request.params.id, access);
    return entry ? response.json(entry) : response.sendStatus(404);
  });
  router.post('/client/:id/end', async (request, response) => {
    const access = token(request);
    if (!access) return response.sendStatus(403);
    await model.end(request.params.id, access);
    return response.status(204).end();
  });
  router.post('/client/:id/files', requireCallClient, raw({ type: 'application/octet-stream', limit: '20mb', inflate: false }), async (request, response) => {
    const access = token(request);
    if (!access) return response.sendStatus(403);
    const file = readUpload(request, true);
    if (!file) return response.status(400).json({ error: 'Choose a supported image, PDF, document, audio, or video file.' });
    const entry = await documents.shareInCall(request.params.id, request.companyId, createHash('sha256').update(access).digest('hex'), file, request.individualId);
    return entry ? response.status(201).json(entry) : response.status(409).json({ error: 'This case call is no longer available for sharing.' });
  });
  router.get('/queue', requireCallStaff, async (request, response) => response.json(await model.list(request.callStaff.userId)));
  router.use('/queue/:id', requireCallStaff, async (request, response, next) => {
    return await model.isRecipient(request.params.id, request.callStaff.userId) ? next() : response.sendStatus(404);
  });
  async function sharedDownload(request, response) {
    if (!ids.test(request.params.fileId)) return response.sendStatus(400);
    const file = await documents.sharedFile(request.params.id, request.params.fileId);
    if (!file) return response.sendStatus(404);
    return response.attachment(file.name).set('X-Content-Type-Options', 'nosniff').type(file.mimeType).send(file.data);
  }
  async function analyzeShared(request, response) {
    const { id, fileId } = request.params;
    if (!ids.test(fileId)) return response.sendStatus(400);
    const caseId = await documents.sharedCaseId(id, fileId);
    return caseId ? document.startAnalysis(caseId, fileId, response) : response.sendStatus(404);
  }
  const uploadShared = raw({ type: 'application/octet-stream', limit: '20mb', inflate: false });
  const requireOutgoingOwner = async (request, response, next) => {
    return await outgoing.staff(request.params.id, request.caseReader) ? next() : response.sendStatus(404);
  };
  const requireSharedClient = async (request, response, next) => {
    const access = token(request);
    const allowed = access && await documents.canReadShared(request.params.id, request.companyId, request.individualId,
      createHash('sha256').update(access).digest('hex'));
    return allowed ? next() : response.sendStatus(404);
  };
  for (const base of ['/queue/:id/files', '/outgoing/:id/files']) {
    const staffAccess = base.startsWith('/outgoing') ? [requireCaseReader, requireOutgoingOwner] : [];
    router.get(base, ...staffAccess, async (request, response) =>
      response.json({ entries: await documents.listShared(request.params.id), analysisAvailable: ai.available }));
    router.get(base + '/:fileId', ...staffAccess, sharedDownload);
    router.post(base + '/:fileId/analyze', ...staffAccess, analyzeShared);
    router.post(base, ...staffAccess, uploadShared, async (request, response) => {
      const file = readUpload(request, true);
      if (!file) return response.status(400).json({ error: 'Choose a supported file.' });
      const result = await documents.shareFromStaff(request.params.id, file);
      return result ? response.status(201).json(result) : response.status(409).json({ error: 'The call is no longer connected.' });
    });
  }
  router.get('/client/:id/files', requireCallClient, requireSharedClient, async (request, response) => {
    const entries = await documents.listShared(request.params.id);
    return response.json({ entries: entries.map(({ id,name,mimeType }) => ({ id,name,mimeType })), analysisAvailable: false });
  });
  router.get('/client/:id/files/:fileId', requireCallClient, requireSharedClient, sharedDownload);
  router.post('/queue/:id/decision', parse, async (request, response) => {
    const { action, answer, consent } = request.body ?? {};
    if (action !== 'declined' && !(action === 'accepted' && consent === true && validSdp(answer, 'answer'))) return response.sendStatus(400);
    if (!(await model.update(request.params.id, action, action === 'accepted' ? answer : null))) {
      return response.status(409).json({ error: 'This caller has already left or been handled.' });
    }
    return response.status(204).end();
  });
  router.post('/queue/:id/end', async (request, response) => {
    await model.end(request.params.id);
    return response.status(204).end();
  });
  router.put('/queue/:id/audio', raw({ type: 'application/octet-stream', limit: '32mb' }), async (request, response) => {
    const audio = request.body;
    const format = request.query.format;
    const expected = format === 'webm' ? '1a45dfa3' : format === 'ogg' ? '4f676753' : '';
    if (!expected || !Buffer.isBuffer(audio) || audio.length < 16 || audio.subarray(0, 4).toString('hex') !== expected) return response.sendStatus(400);
    const id = request.params.id;
    if (!(await model.storeAudio(id, audio, 'audio/' + format))) return response.sendStatus(409);
    await startTranscription(id);
    return response.status(204).end();
  });
  router.post('/queue/:id/transcribe', async (request, response) => {
    if (!ai.available) return response.status(503).json({ error: 'OpenAI is not configured.' });
    if (!(await startTranscription(request.params.id))) {
      return response.status(409).json({ error: 'This recording is unavailable for transcription or is already being processed.' });
    }
    return response.status(202).end();
  });
  router.post('/queue/:id/transcript-tools', parse, async (request, response) => {
    const { action, language } = request.body ?? {};
    if (action !== 'summary' && !(action === 'translate' && typeof language === 'string'
      && /^[\p{L}][\p{L}\p{M} -]{0,59}$/u.test(language))) {
      return response.status(400).json({ error: 'Choose a valid target language.' });
    }
    if (!ai.available) return response.status(503).json({ error: 'OpenAI is not configured.' });
    const id = request.params.id;
    const transcript = await model.transcriptText(id);
    if (!transcript) return response.status(404).json({ error: 'No transcript is available.' });
    try {
      if (action === 'summary') {
        const summary = await ai.summarize(transcript);
        await model.saveSummary(id, summary);
        return response.json({ summary });
      }
      const target = language.trim().toLowerCase();
      const translation = await ai.translate(transcript, target);
      await model.saveTranslation(id, target, translation);
      return response.json({ translations: { [target]: translation } });
    } catch (error) {
      console.error('Call transcript tool failed:', error.message);
      return response.status(502).json({ error: 'OpenAI could not complete the request. Try again.' });
    }
  });
  router.get('/queue/:id/audio', async (request, response) => {
    const record = await model.audio(request.params.id);
    return record?.audio ? response.set('X-Content-Type-Options', 'nosniff').type(record.mime).send(record.audio) : response.sendStatus(404);
  });
  return router;
}

module.exports = { browserCallRoutes };
