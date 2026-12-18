const { Router, json } = require('express');
const { exotelCallModel, normalizeIndianMobile } = require('../models/exotel-calls');
const { browserCallModel } = require('../models/browser-calls');
const { exotelService } = require('../services/exotel');
const { callAI } = require('../services/browser-call-transcription');
const { recordingProcessor } = require('../services/call-recording-processor');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const active = new Set(['queued','in-progress']);

function exotelRoutes(pool, requireClient, requireCaseReader, provider = exotelService()) {
  const router = Router();
  const calls = exotelCallModel(pool);
  const ai = callAI();
  const processRecording = recordingProcessor(browserCallModel(pool), ai);
  const callExpiry = 65 * 60 * 1000;

  async function sync(job) {
    const age = Date.now() - Date.parse(job.createdAt);
    if (!job.sid && job.state === 'starting' && age < callExpiry) {
      return calls.reschedule(job.id, 'unconfirmed', Math.ceil((callExpiry - age) / 1000));
    }
    if (!job.sid || (job.state !== 'recording' && age > callExpiry)) {
      return calls.finish(job.id, 'unconfirmed-ended');
    }

    try {
      const record = await provider.details(job.sid);
      if (active.has(record.Status)) return calls.reschedule(job.id, record.Status, 15);
      if (record.Status !== 'completed') return calls.finish(job.id, record.Status);
      const audio = await provider.recording(record).catch(() => null);
      if (!audio) {
        if (job.endedAt && Date.now() - Date.parse(job.endedAt) > 10 * 60 * 1000) {
          return calls.finish(job.id, 'recording-unavailable', null, true);
        }
        return calls.reschedule(job.id, 'recording', 30);
      }
      return calls.finish(job.id, 'completed', audio, true);
    } catch (error) {
      console.error('Exotel call sync failed:', error.name);
      return calls.reschedule(job.id, job.state, 30);
    }
  }

  if (provider.available) {
    let syncing = false;
    const timer = setInterval(async () => {
      if (syncing) return;
      syncing = true;
      try {
        const jobs = await calls.due();
        for (const result of await Promise.allSettled(jobs.map(sync))) {
          if (result.status === 'rejected') console.error('Exotel recording update failed:', result.reason.code ?? result.reason.name);
        }
        if (ai.available) {
          const { rows } = await pool.query(`SELECT id FROM browser_calls WHERE exotel_status='completed' AND audio IS NOT NULL AND cloud_consent
            AND (transcript_state IS NULL OR transcript_state='not_configured' OR
              (transcript_state='processing' AND transcript_started_at < now()-interval '10 minutes'))
            ORDER BY ended_at LIMIT 4`);
          for (const { id } of rows) await processRecording(id, { summarize: true });
        }
      } catch (error) {
        console.error('Exotel call worker failed:', error.code ?? error.name);
      } finally { syncing = false; }
    }, 5000);
    timer.unref();
  }

  async function connect(call, response) {
    if (call.error) return response.status(409).json({ error: call.error });

    let record;
    try { record = await provider.connect(call); }
    catch (error) {
      if (error.definitive) {
        await calls.finish(call.id, 'failed');
        return response.status(502).json({ error: 'Exotel rejected this call. Check the provider account and phone configuration.' });
      }
      await calls.reschedule(call.id, 'unconfirmed', 3900);
      return response.status(202).json({ id: call.id, status: 'unconfirmed' });
    }
    await calls.sent(call.id, record.Sid);
    return response.status(201).json({ id: call.id, status: 'queued' });
  }
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  async function advocatePhone() {
    const { rows: [account] } = await pool.query('SELECT callback_phone FROM main_advocate_account WHERE singleton');
    return normalizeIndianMobile(account?.callback_phone || process.env.EXOTEL_STAFF_PHONE);
  }
  router.get('/staff/availability', requireCaseReader, async (request, response) => {
    const phone = request.caseReader ? '' : await advocatePhone();
    return response.json({
      enabled: provider.available && Boolean(request.caseReader || phone),
      providerAvailable: provider.available,
      callbackPhone: request.caseReader ? undefined : phone,
    });
  });
  router.put('/staff/callback-phone', requireCaseReader, json({ limit: '1kb' }), async (request, response) => {
    if (request.caseReader) return response.sendStatus(403);
    const callbackPhone = normalizeIndianMobile(request.body?.phone);
    if (!callbackPhone) return response.status(400).json({ error: 'Enter a valid Indian mobile number.' });
    await pool.query('UPDATE main_advocate_account SET callback_phone=$1 WHERE singleton', [callbackPhone]);
    return response.json({ callbackPhone, enabled: provider.available });
  });
  router.post('/staff/cases/:caseId', requireCaseReader, json({ limit: '2kb' }), async (request, response) => {
    const { caseId } = request.params;
    if (!provider.available) return response.status(503).json({ error: 'Exotel is not configured.' });
    if (!uuid.test(caseId) || request.body?.consent !== true) return response.sendStatus(400);
    const reader = request.caseReader;
    const call = await calls.reserve(null, null, caseId, reader?.userId ?? null, false, {
      admin: !reader, advocateId: reader?.advocateId ?? null, clerkId: reader?.role === 'clerk' ? reader.userId : null,
      adminPhone: reader ? null : await advocatePhone(),
    });
    return connect(call, response);
  });
  router.use(requireClient);
  router.get('/availability', (_request, response) => response.json({ enabled: provider.available }));
  router.post('/cases/:caseId', json({ limit: '2kb' }), async (request, response) => {
    if (!provider.available) return response.status(503).json({ error: 'Exotel is not configured.' });
    const { caseId } = request.params;
    const { recipientId, consent, cloudConsent } = request.body ?? {};
    if (!uuid.test(caseId) || typeof recipientId !== 'string' || !uuid.test(recipientId) || consent !== true) {
      return response.status(400).json({ error: 'Select a case contact and agree to call recording.' });
    }
    return connect(await calls.reserve(request.companyId, request.individualId, caseId, recipientId, cloudConsent === true), response);
  });
  router.get('/calls/:id', async (request, response) => {
    if (!uuid.test(request.params.id)) return response.sendStatus(400);
    const status = await calls.status(request.companyId, request.individualId, request.params.id);
    return status ? response.json(status) : response.sendStatus(404);
  });
  return router;
}

module.exports = { exotelRoutes };
