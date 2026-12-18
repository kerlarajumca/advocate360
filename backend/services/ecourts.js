const endpoint = 'https://webapi.ecourtsindia.com/api/partner';
const cnrPattern = /^[A-Z0-9]{16}$/;
const casePage = (cnr) => 'https://ecourtsindia.com/cnr/' + cnr;
const text = (value) => typeof value === 'string' ? value : '';
const names = (value) => Array.isArray(value) ? value.filter((item) => typeof item === 'string').join(', ') : '';

function ecourtService({ key = process.env.ECOURTS_API_KEY?.trim(), request = fetch } = {}) {
  async function get(path) {
    if (!key) throw Object.assign(new Error('Set ECOURTS_API_KEY in the backend environment to enable court research.'), { status: 503 });
    let response;
    try {
      response = await request(endpoint + path, {
        headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      const message = error.name === 'TimeoutError'
        ? 'eCourtsIndia did not respond within 20 seconds. Try again or narrow your search.'
        : 'Could not reach eCourtsIndia. Try again.';
      throw Object.assign(new Error(message), { status: 502 });
    }
    if (!response.ok) {
      const messages = {
        401: 'eCourtsIndia rejected the API key.', 403: 'The API key does not allow this request.',
        402: 'Check the credit balance in your eCourtsIndia account.', 429: 'eCourtsIndia rate limit reached. Try again shortly.',
        404: 'The case record was not found in eCourtsIndia.', 400: 'eCourtsIndia rejected the search parameters.',
      };
      throw Object.assign(new Error(messages[response.status] ?? 'eCourtsIndia could not complete the request.'), { status: 502 });
    }
    const body = await response.json().catch(() => null);
    if (!body?.data) throw Object.assign(new Error('eCourtsIndia returned an unexpected response.'), { status: 502 });
    return body.data;
  }

  return {
    available: Boolean(key),
    async search({ query, page, courtLevel }) {
      const params = new URLSearchParams({ query, page: String(page), pageSize: '10', includeFacetCounts: 'false' });
      if (courtLevel) params.set('courtLevels', courtLevel);
      const data = await get('/v2/search?' + params);
      if (!Array.isArray(data.results)) throw Object.assign(new Error('eCourtsIndia returned an unexpected search response.'), { status: 502 });
      const entries = data.results.filter((item) => item && cnrPattern.test(item.cnr)).map((item) => ({
        cnr: item.cnr,
        title: [names(item.petitioners), names(item.respondents)].filter(Boolean).join(' v. ') || text(item.registrationNumber) || item.cnr,
        court: text(data.enumDescriptions?.enumLookup?.courtCode?.[item.courtCode]) || text(item.courtCode),
        status: text(data.enumDescriptions?.enumLookup?.caseStatus?.[item.caseStatus]) || text(item.caseStatus),
        decisionDate: text(item.decisionDate),
        provisions: names(item.actsAndSections) || text(item.actsAndSections),
        source: casePage(item.cnr),
      }));
      return { entries, hasNextPage: data.hasNextPage === true || (typeof data.hasNextPage !== 'boolean' && page * 10 < Number(data.totalHits)) };
    },
    async judgments(cnr) {
      const data = await get('/case/' + cnr);
      if (!data.courtCaseData) throw Object.assign(new Error('eCourtsIndia returned an unexpected case record.'), { status: 502 });
      const orders = data.courtCaseData.judgmentOrders;
      return { entries: (Array.isArray(orders) ? orders : [])
        .filter((order) => order && /^order-\d+\.pdf$/i.test(order.orderUrl))
        .map((order) => ({ date: text(order.orderDate), label: text(order.orderType) || 'Judgment or final order',
          source: casePage(cnr) + '/truecopy/' + order.orderUrl })) };
    },
  };
}

module.exports = { ecourtService, cnrPattern };
