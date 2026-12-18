const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const { validClientEmail } = require('../services/document-request-email');
const companyLimits = { name: 160, address: 500, email: 254, phone: 40, contactName: 160, contactMobile: 40, contactEmail: 254 };
const advocateLimits = { name: 160, enrollment: 80, practice: 180, email: 254, phone: 40 };
const caseLimits = {
  title: 180, reference: 180, practiceArea: 180, type: 180, nature: 180, state: 180,
  district: 180, courtType: 180, court: 180, client: 180, opposingParty: 180, advocate: 180,
  clientPhone: 32, clientEmail: 254, opposingAdvocatePhone: 32,
  claimAmount: 30, status: 180, number: 180, nextHearing: 10,
};

function normalizeCasePhones(details) {
  for (const key of ['clientPhone', 'opposingAdvocatePhone']) {
    const phone = details[key].replace(/[\s().-]/g, '');
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) return false;
    details[key] = phone;
  }
  return true;
}

function recordDetails(body, limits) {
  const fields = {};
  for (const [key, limit] of Object.entries(limits)) {
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.trim().length > limit) return null;
    fields[key] = value.trim();
  }
  return fields;
}

function legacyDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

function databaseError(resource) {
  return (error, _request, response, _next) => {
    if (error.status === 413) return response.status(413).json({ error: 'The record is too large.' });
    if (error.status === 400 || error.code === '22P02') return response.status(400).json({ error: 'Invalid record.' });
    console.error(`${resource} operation failed:`, error.code ?? error.name);
    return response.status(503).json({ error: `The ${resource} register is unavailable.` });
  };
}

function advocateController(model) {
  return {
    async list(_request, response) {
      return response.json({ entries: await model.list() });
    },
    async save(request, response) {
      const { id } = request.params;
      const details = recordDetails(request.body ?? {}, advocateLimits);
      if (!details?.name) return response.status(400).json({ error: 'Enter an advocate name and check field lengths.' });
      const record = await model.save(id, details);
      if (!record) return response.status(404).json({ error: 'Advocate could not be found.' });
      return response.status(id ? 200 : 201).json(record);
    },
    async remove(request, response) {
      if (!(await model.remove(request.params.id))) return response.status(404).json({ error: 'Advocate could not be found.' });
      return response.sendStatus(204);
    },
    error(error, request, response, next) {
      if (error.code === '23503') return response.status(409).json({ error: 'Reassign this advocate’s cases before deleting the record.' });
      return databaseError('advocate')(error, request, response, next);
    },
  };
}

function companyController(model) {
  return {
    async resetPassword(request, response) {
      const id = request.params.id.toLowerCase();
      if (!uuid.test(id)) return response.status(400).json({ error: 'Invalid company ID.' });
      const credentials = await model.resetPassword(id);
      if (!credentials) return response.status(404).json({ error: 'Company could not be found.' });
      return response.json(credentials);
    },
    async list(_request, response) {
      return response.json({ entries: await model.list() });
    },
    async save(request, response) {
      const { id } = request.params;
      const details = recordDetails(request.body ?? {}, companyLimits);
      if (!details?.name) return response.status(400).json({ error: 'Enter a company name and check field lengths.' });
      const record = await model.save(id, details);
      if (!record) return response.status(404).json({ error: 'Company could not be found.' });
      return response.status(id ? 200 : 201).json(record);
    },
    async importLegacy(request, response) {
      const body = request.body ?? {};
      const details = recordDetails(body, companyLimits);
      if (!details?.name || typeof body.id !== 'string' || !uuid.test(body.id)) {
        return response.status(400).json({ error: 'Invalid browser-saved company.' });
      }
      await model.importLegacy(body.id, details, legacyDate(body.createdAt));
      return response.sendStatus(204);
    },
    async remove(request, response) {
      if (!(await model.remove(request.params.id))) return response.status(404).json({ error: 'Company could not be found.' });
      return response.sendStatus(204);
    },
    error(error, request, response, next) {
      if (error.code === '23503') return response.status(409).json({ error: 'Reassign this company’s cases before deleting it.' });
      return databaseError('company')(error, request, response, next);
    },
  };
}

function caseController(model) {
  return {
    async companyCases(request, response) {
      return response.json({ entries: await model.companyCases(request.companyId, request.individualId) });
    },
    async list(request, response) {
      return response.json({ entries: await model.list(request.caseReader) });
    },
    async listDemo(_request, response) {
      return response.json(await model.listDemo());
    },
    async create(request, response) {
      const body = request.body ?? {};
      const details = recordDetails(body, caseLimits);
      const advocateId = body.advocateId ?? null;
      if (!details?.title || !details.client || (body.companyId !== null && !uuid.test(body.companyId)) || typeof body.courtId !== 'string' || !uuid.test(body.courtId)
          || (advocateId !== null && (typeof advocateId !== 'string' || !uuid.test(advocateId)))
          || (details.claimAmount && !/^\d+(\.\d{1,2})?$/.test(details.claimAmount))) {
        return response.status(400).json({ error: 'Enter a case title and client, and select a client type and court.' });
      }
      if (!normalizeCasePhones(details)) return response.status(400).json({ error: 'Enter contact phone numbers with their country code, such as +91.' });
      if (details.clientEmail && !validClientEmail(details.clientEmail)) return response.status(400).json({ error: 'Enter a valid client email address.' });
      delete details.advocate;
      const record = await model.create(body.courtId, details, advocateId, body.companyId);
      if (!record) return response.status(400).json({ error: 'Check that the selected company, court, and advocate are still in Masters.' });
      return response.status(201).json(record);
    },
    async update(request, response) {
      const body = request.body ?? {};
      const details = recordDetails(body, caseLimits);
      const { id } = request.params;
      const courtId = body.courtId ?? null;
      const reader = request.caseReader;
      const companyId = reader ? null : body.companyId;
      if (!uuid.test(id) || (companyId !== null && !uuid.test(companyId)) || !details?.title || !details.client
          || (courtId !== null && (typeof courtId !== 'string' || !uuid.test(courtId)))
          || (details.claimAmount && !/^\d+(\.\d{1,2})?$/.test(details.claimAmount))) {
        return response.status(400).json({ error: reader ? 'Check the case title, client, court, and claim amount.' : 'Enter a case title and client and select a client type.' });
      }
      if (!normalizeCasePhones(details)) return response.status(400).json({ error: 'Enter contact phone numbers with their country code, such as +91.' });
      if (details.clientEmail && !validClientEmail(details.clientEmail)) return response.status(400).json({ error: 'Enter a valid client email address.' });
      delete details.status;
      delete details.court;
      delete details.courtType;
      delete details.advocate;
      const record = await model.update(id, courtId, details, companyId, reader);
      if (!record) return response.status(404).json({ error: 'The case, company, or selected court could not be found.' });
      return response.json(record);
    },
    async history(request, response) {
      if (!uuid.test(request.params.id)) return response.status(400).json({ error: 'Invalid case record.' });
      const entries = await model.history(request.params.id);
      return response.json({ entries });
    },
    async assignAdvocate(request, response) {
      const { id } = request.params;
      const { advocateId } = request.body ?? {};
      if (!uuid.test(id) || (advocateId !== null && (typeof advocateId !== 'string' || !uuid.test(advocateId)))) {
        return response.status(400).json({ error: 'Select a valid advocate or choose Unassigned.' });
      }
      const record = await model.assignAdvocate(id, advocateId);
      if (!record) return response.status(404).json({ error: 'The case or selected advocate could not be found.' });
      return response.json(record);
    },
    async assignClerk(request, response) {
      const { id } = request.params;
      const { clerkId } = request.body ?? {};
      if (!uuid.test(id) || (clerkId !== null && (typeof clerkId !== 'string' || !uuid.test(clerkId)))) {
        return response.status(400).json({ error: 'Select an enabled clerk or choose Unassigned.' });
      }
      const record = await model.assignClerk(id, clerkId);
      return record ? response.json(record) : response.status(404).json({ error: 'The case or enabled clerk could not be found.' });
    },
    async updateStatus(request, response) {
      const { id } = request.params;
      const fields = recordDetails(request.body ?? {}, { status: 180, notes: 2000 });
      if (!uuid.test(id) || !fields?.status || !fields.notes) {
        return response.status(400).json({ error: 'Enter a status and describe what happened.' });
      }
      const record = await model.updateStatus(id, fields.status, fields.notes, request.caseReader);
      if (!record) return response.status(404).json({ error: 'Case could not be found.' });
      return response.json(record);
    },
    async importLegacy(request, response) {
      const body = request.body ?? {};
      const details = recordDetails(body, caseLimits);
      if (!details?.title || typeof body.id !== 'string' || !uuid.test(body.id)) {
        return response.status(400).json({ error: 'Invalid browser-saved case.' });
      }
      for (const key of ['companyId', 'company', 'notes', 'filingDate']) {
        if (typeof body[key] === 'string') details[key] = body[key];
      }
      const courtId = typeof body.courtId === 'string' && uuid.test(body.courtId) ? body.courtId : null;
      await model.importLegacy(body.id, courtId, details, legacyDate(body.createdAt));
      return response.sendStatus(204);
    },
    error: databaseError('case'),
  };
}

module.exports = { companyController, caseController, advocateController };
