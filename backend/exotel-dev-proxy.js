const http = require('node:http');
const { normalizeIndianMobile } = require('./models/exotel-calls');

const inboundPath = /^\/api\/exotel\/inbound\/[a-f0-9]{64}$/;
const backend = 'http://127.0.0.1:3000';
const testCaller = normalizeIndianMobile(process.env.EXOTEL_DEV_TEST_CALLER);
const testAdvocate = normalizeIndianMobile(process.env.EXOTEL_DEV_TEST_ADVOCATE);
const noDestination = { destination: { numbers: [] }, fetch_after_attempt: false, record: false };

if (!testCaller || !testAdvocate || testCaller === testAdvocate) {
  throw new Error('Set EXOTEL_DEV_TEST_CALLER and EXOTEL_DEV_TEST_ADVOCATE to two different test mobile numbers.');
}

http.createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const path = request.url.split('?', 1)[0];
  if (request.method !== 'GET' || !inboundPath.test(path)) {
    response.writeHead(404).end();
    return;
  }

  const url = new URL(request.url, backend);
  const caller = normalizeIndianMobile(url.searchParams.get('From') ??
    url.searchParams.get('CallFrom') ?? url.searchParams.get('Callfrom'));
  const direction = url.searchParams.get('Direction');
  const target = new URL(path, backend);
  target.searchParams.set('Direction', direction === 'incoming' && caller === testCaller ? 'incoming' : '');
  if (direction === 'incoming' && caller === testCaller) target.searchParams.set('From', testCaller);
  const plain = url.searchParams.get('format') === 'plain';
  const logResult = (status, destinations = 0) => {
    console.log(JSON.stringify({
      time: new Date().toISOString(),
      format: plain ? 'plain' : 'json',
      incoming: direction === 'incoming',
      callerMatched: caller === testCaller,
      status,
      destinations,
    }));
  };

  try {
    const result = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(4000) });
    if (!result.ok) {
      logResult(result.status);
      return response.writeHead(result.status).end();
    }
    const routing = await result.json();
    const matches = routing.destination?.numbers;
    const payload = matches?.length === 1 && matches[0] === testAdvocate
      ? { ...noDestination, destination: { numbers: [testAdvocate] } }
      : noDestination;
    logResult(200, payload.destination.numbers.length);
    if (plain) {
      return response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end(payload.destination.numbers.join(','));
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
  } catch {
    logResult(502);
    if (!response.headersSent) response.writeHead(502);
    response.end();
  }
}).listen(3011, '127.0.0.1', () => {
  console.log('Exotel dev proxy listening on 127.0.0.1:3011');
});
