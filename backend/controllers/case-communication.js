const { Router, json } = require('express');
const { caseMessages } = require('../models/case-messages');
const { normalizeIndianMobile } = require('../models/exotel-calls');
const { exotelService } = require('../services/exotel');
const { documentRequestEmail, validClientEmail } = require('../services/document-request-email');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function caseCommunication(pool, provider = exotelService(), email = documentRequestEmail()) {
  const router = Router({ mergeParams: true });
  const messages = caseMessages(pool);
  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    const reader = request.caseReader;
    request.communicationScope = [request.params.id, !reader, reader?.advocateId ?? null,
      reader?.role === 'clerk' ? reader.userId : null];
    next();
  });
  router.get('/upload-request', async (request, response) => {
    const { email: recipient } = await messages.clientEmail(request.communicationScope);
    return response.json({ canSend: email.available && validClientEmail(recipient), recipient: recipient || null,
      link: email.link(request.params.id) });
  });
  router.post('/upload-request', json({ limit: '1kb' }), async (request, response) => {
    const { id, expectedRecipient } = request.body ?? {};
    if (typeof id !== 'string' || !uuid.test(id)) return response.sendStatus(400);
    const keys = request.communicationScope;
    const { email: recipient, reference } = await messages.clientEmail(keys);
    if (!email.available || !validClientEmail(recipient)) {
      return response.status(409).json({ error: 'A client email, public portal URL, and email provider are required.' });
    }
    if (recipient !== expectedRecipient) return response.status(409).json({ error: 'The client email has changed. Reopen this case before sending.' });
    const text = `Please sign in to Advocate 360 with your client account and upload the requested documents for your case:\n\n${email.link(request.params.id)}`;
    const record = await messages.insert(keys, { id, channel: 'email', body: text, direction: 'outgoing', recipient, status: 'pending' });
    if (!record) return response.status(409).json({ error: 'The request already exists or case access changed.' });
    const subject = reference && !/[\[\]\r\n]/.test(reference)
      ? `[Case ${reference}] Document upload request from Advocate 360` : undefined;
    const status = await email.send({ id, recipient, text, subject }).catch(() => 'unconfirmed');
    await messages.finish(id, status);
    return response.status(201).json({ status });
  });
  router.get('/:channel', async (request, response) => {
    const { channel } = request.params;
    const offset = Number(request.query.offset ?? 0);
    if (!['sms', 'whatsapp', 'email'].includes(channel) || !Number.isInteger(offset) || offset < 0 || offset > 100000) return response.sendStatus(400);
    const keys = request.communicationScope;
    const page = await messages.list(keys, channel, offset);
    return response.json({ ...page, template: channel === 'sms' ? provider.smsBody : undefined,
      canSend: channel === 'sms' && Boolean(provider.smsBody && normalizeIndianMobile(await messages.contact(keys))) });
  });
  router.post('/:channel', json({ limit: '16kb' }), async (request, response) => {
    const { channel } = request.params;
    const { id, body, direction } = request.body ?? {};
    if (!['sms', 'whatsapp', 'email'].includes(channel) || typeof id !== 'string'
      || !uuid.test(id)) return response.sendStatus(400);
    const keys = request.communicationScope;
    const sms = channel === 'sms';
    const text = sms ? provider.smsBody : typeof body === 'string' ? body.trim() : '';
    const recipient = sms ? normalizeIndianMobile(await messages.contact(keys)) : null;
    if (sms && (!text || !recipient)) return response.status(409).json({ error: 'Configure Exotel SMS and add a valid client mobile number.' });
    if (!sms && (!text || text.length > 4000 || !['incoming', 'outgoing'].includes(direction))) return response.sendStatus(400);
    const record = await messages.insert(keys, { id, channel, body: text, direction: sms ? 'outgoing' : direction,
      recipient, status: sms ? 'pending' : 'logged' });
    if (!record) return response.status(409).json({ error: 'The entry already exists or your case access changed. Refresh the history.' });
    if (!sms) return response.status(201).json(record);
    const status = await provider.sendSms(recipient).catch(() => 'unconfirmed');
    await messages.finish(id, status);
    return response.status(201).json({ ...record, status });
  });
  return router;
}

module.exports = { caseCommunication };
