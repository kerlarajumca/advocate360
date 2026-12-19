const { Router, json, raw } = require('express');
const { userRoutes } = require('./users');
const { exotelRoutes } = require('./exotel');
const { whatsappWebRoute } = require('./whatsapp-web');
const { caseCommunication } = require('../controllers/case-communication');
const { legalAssistant } = require('../controllers/legal-assistant');
const { hearingReminders } = require('../controllers/hearing-reminders');
const { exotelInboundRoute } = require('./exotel-inbound');
const { browserCallRoutes } = require('./browser-calls');
const { ringtoneRoutes } = require('./ringtones');
const { demoSessionModel } = require('../models/session');
const { courtModel } = require('../models/courts');
const { caseTypeModel } = require('../models/case-types');
const { templateModel } = require('../models/templates');
const { caseModel } = require('../models/cases');
const { caseWorkload } = require('../models/case-workload');
const { ecourtService, cnrPattern } = require('../services/ecourts');
const { caseResearchModel } = require('../models/case-research');
const { browserCallModel } = require('../models/browser-calls');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const { companyModel } = require('../models/companies');
const { advocateModel } = require('../models/advocates');
const { checkDatabase } = require('../models/health');
const { caseDocumentModel } = require('../models/case-documents');
const { caseTypeTemplateModel } = require('../models/case-type-templates');
const { documentAnalysis } = require('../services/document-analysis');
const { authController } = require('../controllers/auth');
const { courtController } = require('../controllers/court');
const { caseTypeController } = require('../controllers/case-type');
const { templateController } = require('../controllers/template');
const { caseController, companyController, advocateController } = require('../controllers/records');
const { healthController } = require('../controllers/health');
const { caseDocumentController } = require('../controllers/case-documents');
const { documentReview } = require('../controllers/document-review');
const { caseTypeTemplateController } = require('../controllers/case-type-templates');

function registerRoutes(controller, limit) {
  const router = Router();
  const parse = json({ limit });
  router.get('/', controller.list);
  router.post('/', parse, controller.save);
  router.put('/:id', parse, controller.save);
  router.delete('/:id', controller.remove);
  if (controller.resetPassword) router.post('/:id/reset-password', controller.resetPassword);
  if (controller.importLegacy) router.post('/import', parse, controller.importLegacy);
  router.use(controller.error);
  return router;
}

function apiRoutes(pool, { demo, mainPasswordHash }) {
  const api = Router();
  api.get('/health', healthController(() => checkDatabase(pool)));
  if (demo) api.use('/whatsapp-web/import', whatsappWebRoute(pool));
  api.get('/exotel/inbound/:token', exotelInboundRoute(pool));

  if (demo || mainPasswordHash) {
    const auth = authController(demoSessionModel(pool, { mainPasswordHash }));
    api.post('/legal-assistant', auth.requireCaseReader, json({ limit: '160kb' }), legalAssistant());
    api.use('/users', auth.requireAdmin, userRoutes(pool));
    api.get('/case-workload', auth.requireAdmin, async (_request, response) => {
      response.json({ entries: await caseWorkload(pool) });
    });
    api.use('/browser-calls', browserCallRoutes(pool, auth.requireCallStaff, auth.requireCallClient, auth.requireCallParticipant, auth.requireCaseReader));
    api.use('/exotel', exotelRoutes(pool, auth.requireCallClient, auth.requireCaseReader));
    api.use('/ringtones', (request, response, next) =>
      request.method === 'GET' ? auth.requireCaseReader(request, response, next) : auth.requireAdmin(request, response, next),
    ringtoneRoutes(pool));
    api.use('/auth', (_request, response, next) => {
      response.set('Cache-Control', 'no-store');
      next();
    });
    api.post('/auth/login', json({ limit: '4kb' }), auth.login);
    api.get('/auth/session', auth.session);
    api.post('/auth/logout', auth.logout);

    const courtsController = courtController(courtModel(pool));
    api.get('/courts', auth.requireCaseReader, courtsController.list, courtsController.error);
    api.use('/courts', auth.requireAdmin, registerRoutes(courtsController, '16kb'));
    const caseTypes = registerRoutes(caseTypeController(caseTypeModel(pool)), '8kb');
    const caseTemplates = Router({ mergeParams: true });
    const caseTemplate = caseTypeTemplateController(caseTypeTemplateModel(pool), documentAnalysis());
    caseTemplates.get('/', caseTemplate.validate, caseTemplate.list);
    caseTemplates.post('/', caseTemplate.validate, raw({ type: 'application/octet-stream', limit: '10mb', inflate: false }), caseTemplate.upload);
    caseTemplates.put('/:id', caseTemplate.validate, json({ limit: '256kb' }), caseTemplate.save);
    caseTemplates.post('/:id/retry', caseTemplate.validate, caseTemplate.retry);
    caseTemplates.use(caseTemplate.error);
    caseTypes.use('/:caseTypeId/templates', caseTemplates);
    api.use('/case-types', auth.requireAdmin, caseTypes);
    api.use('/companies', auth.requireAdmin, registerRoutes(companyController(companyModel(pool)), '16kb'));
    api.use('/advocates', auth.requireAdmin, registerRoutes(advocateController(advocateModel(pool)), '8kb'));

    const templates = Router();
    const template = templateController(templateModel(pool));
    templates.get('/:id', template.get);
    templates.put('/:id', json({ limit: '10mb' }), template.save);
    templates.use(template.error);
    api.use('/templates', auth.requireAdmin, templates);

    const cases = Router();
    const casesModel = caseModel(pool);
    const casesController = caseController(casesModel);
    const ecourts = ecourtService();
    const savedResearch = caseResearchModel(pool);
    const caseCalls = browserCallModel(pool);
    async function checkCaseScope(request, response, next) {
      const reader = request.caseReader;
      const id = request.params.caseId ?? request.params.id;
      if (!uuid.test(id)) return response.sendStatus(400);
      const { rowCount } = await pool.query(`SELECT 1 FROM cases WHERE id=$1 AND
        ($4::boolean OR advocate_id=$2 OR clerk_id=$3)`,
      [id, reader?.advocateId, reader?.role === 'clerk' ? reader.userId : null, !reader]);
      return rowCount ? next() : response.sendStatus(404);
    }
    api.get('/company-portal/cases', auth.requireCompany, casesController.companyCases);
    api.get('/individual-portal/cases', auth.requireIndividual, casesController.companyCases);
    api.get('/client-portal/cases/:id/history', auth.requireCallClient, async (request, response) => {
      response.set('Cache-Control', 'no-store');
      if (!uuid.test(request.params.id)) return response.sendStatus(400);
      const entries = await casesModel.clientHistory(request.params.id, request.companyId, request.individualId);
      return entries === null ? response.sendStatus(404) : response.json({ entries });
    });
    async function checkClientCallHistory(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const { id } = request.params;
      if (!uuid.test(id)) return response.sendStatus(400);
      const { rowCount } = await pool.query(`SELECT 1 FROM cases c WHERE c.id=$1
        AND (c.company_id=$2 OR (c.company_id IS NULL AND EXISTS
          (SELECT 1 FROM workspace_user_cases WHERE case_id=c.id AND user_id=$3)))`,
      [id,request.companyId,request.individualId]);
      return rowCount ? next() : response.sendStatus(404);
    }
    api.get('/client-portal/cases/:id/calls', auth.requireCallClient, checkClientCallHistory, async (request, response) => {
      const offset = Number(request.query.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return response.sendStatus(400);
      return response.json(await caseCalls.caseHistory(request.params.id, offset, undefined, request));
    });
    api.get('/client-portal/cases/:id/calls/:callId/audio', auth.requireCallClient, checkClientCallHistory, async (request, response) => {
      if (!uuid.test(request.params.callId)) return response.sendStatus(400);
      const record = await caseCalls.caseAudio(request.params.id, request.params.callId, request);
      return record?.audio ? response.set('X-Content-Type-Options', 'nosniff').type(record.mime).send(record.audio) : response.sendStatus(404);
    });
    cases.get('/', auth.requireCaseReader, casesController.list);
    cases.post('/', auth.requireAdmin, json({ limit: '16kb' }), casesController.create);
    cases.post('/import', auth.requireAdmin, json({ limit: '16kb' }), casesController.importLegacy);
    cases.put('/:id', auth.requireCaseReader, json({ limit: '16kb' }), casesController.update);
    cases.put('/:id/advocate', auth.requireAdmin, json({ limit: '4kb' }), casesController.assignAdvocate);
    cases.put('/:id/clerk', auth.requireAdmin, json({ limit: '4kb' }), casesController.assignClerk);
    cases.get('/:id/history', auth.requireCaseReader, checkCaseScope, casesController.history);
    const reminders = hearingReminders(pool);
    cases.get('/:id/hearing-reminders', auth.requireCaseReader, checkCaseScope, reminders.get);
    cases.put('/:id/hearing-reminders', auth.requireCaseReader, checkCaseScope, json({ limit: '2kb' }), reminders.save);
    cases.use('/:id/communication', auth.requireCaseReader, checkCaseScope, caseCommunication(pool));
    cases.get('/:id/calls', auth.requireCaseReader, checkCaseScope, async (request, response) => {
      const offset = Number(request.query.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return response.sendStatus(400);
      const direction = request.query.direction;
      if (direction !== undefined && !['incoming','outgoing'].includes(direction)) return response.sendStatus(400);
      return response.json(await caseCalls.caseHistory(request.params.id, offset, direction));
    });
    cases.get('/:id/calls/:callId/audio', auth.requireCaseReader, checkCaseScope, async (request, response) => {
      if (!uuid.test(request.params.callId)) return response.sendStatus(400);
      const record = await caseCalls.caseAudio(request.params.id, request.params.callId);
      return record?.audio ? response.set('X-Content-Type-Options', 'nosniff').type(record.mime).send(record.audio) : response.sendStatus(404);
    });
    const research = Router({ mergeParams: true });
    research.use(auth.requireCaseReader, (request, response, next) =>
      request.caseReader?.role === 'clerk' ? response.sendStatus(403) : next(), checkCaseScope);
    research.get('/', async (request, response) => response.json({
      available: ecourts.available, saved: await savedResearch.list(request.params.id),
    }));
    research.get('/saved/:searchId', async (request, response) => {
      if (!uuid.test(request.params.searchId)) return response.sendStatus(400);
      const record = await savedResearch.search(request.params.id, request.params.searchId);
      return record ? response.json(record) : response.sendStatus(404);
    });
    research.get('/search', async (request, response) => {
      const query = typeof request.query.query === 'string' ? request.query.query.trim() : '';
      const page = Number(request.query.page ?? 1);
      const { courtLevel } = request.query;
      if (query.length < 3 || query.length > 240 || !Number.isInteger(page) || page < 1 || page > 100
          || (courtLevel !== undefined && !['SC', 'HC', 'DC', 'TRIBUNAL'].includes(courtLevel))) {
        return response.status(400).json({ error: 'Enter 3–240 search characters and select a valid court level.' });
      }
      const fetched = await ecourts.search({ query, page, courtLevel });
      const result = { ...fetched, hasNextPage: page < 100 && fetched.hasNextPage };
      const saved = await savedResearch.saveSearch(request.params.id, { query, page, courtLevel, result });
      return response.json({ ...result, saved });
    });
    research.get('/:cnr/judgments', async (request, response) => {
      if (!cnrPattern.test(request.params.cnr)) return response.status(400).json({ error: 'Invalid CNR.' });
      const { id, cnr } = request.params;
      const saved = await savedResearch.judgments(id, cnr);
      if (saved) return response.json(saved);
      const result = await ecourts.judgments(cnr);
      await savedResearch.saveJudgments(id, cnr, result);
      return response.json(result);
    });
    research.use((error, _request, response, next) => {
      if (![502, 503].includes(error.status)) return next(error);
      return response.status(error.status).json({ error: error.message });
    });
    cases.use('/:id/research', research);
    cases.post('/:id/status', auth.requireCaseReader, json({ limit: '8kb' }), casesController.updateStatus);
    const documents = Router({ mergeParams: true });
    const document = caseDocumentController(caseDocumentModel(pool), documentAnalysis());
    const uploadBody = raw({ type: 'application/octet-stream', limit: '10mb', inflate: false });
    documents.get('/', auth.requireCaseReader, document.validate, checkCaseScope, document.list);
    documents.post('/', auth.requireCaseReader, document.validate, checkCaseScope, uploadBody, document.upload);
    documents.get('/:id/download', auth.requireCaseReader, document.validate, checkCaseScope, document.download);
    documents.post('/:id/translate', auth.requireCaseReader, document.validate, checkCaseScope, json({ limit: '1kb' }), document.translate);
    documents.get('/:id/versions', auth.requireCaseReader, document.validate, checkCaseScope, document.versions);
    documents.post('/:id/versions', auth.requireCaseReader, document.validate, checkCaseScope, uploadBody, document.addVersion);
    const review = documentReview(pool);
    documents.get('/:id/review', auth.requireCaseReader, document.validate, checkCaseScope, review.read);
    documents.put('/:id/review', auth.requireCaseReader, document.validate, checkCaseScope, json({ limit: '1mb' }), review.save);
    documents.delete('/:id', auth.requireAdmin, document.validate, document.remove);
    documents.post('/:id/analyze', auth.requireAdmin, document.validate, document.analyze);
    documents.use(document.error);
    cases.use('/:caseId/documents', documents);
    const clientDocuments = Router({ mergeParams: true });
    clientDocuments.use(auth.requireCallClient, (_request, response, next) => {
      response.set('Cache-Control', 'no-store');
      next();
    });
    clientDocuments.get('/', document.validate, document.clientList);
    clientDocuments.post('/', document.validate, uploadBody, document.clientUpload);
    clientDocuments.get('/:id/download', document.validate, document.clientDownload);
    clientDocuments.use(document.error);
    api.use('/client-portal/cases/:caseId/documents', clientDocuments);
    cases.use(casesController.error);
    api.use('/cases', cases);
    if (demo) api.get('/demo-cases', auth.requireAdmin, casesController.listDemo, casesController.error);
  }

  api.use((_request, response) => response.status(404).json({ error: 'API route not found' }));
  api.use((error, _request, response, _next) => {
    if (error.status === 400 || error.status === 413) return response.status(error.status).json({ error: 'Invalid request.' });
    console.error('API operation failed:', error.code ?? error.name);
    return response.status(503).json({ error: 'The service is temporarily unavailable.' });
  });
  return api;
}

module.exports = { apiRoutes };
