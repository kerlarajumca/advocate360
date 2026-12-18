const { createHmac } = require('node:crypto');

const ttlSeconds = 2 * 60 * 60;
const turnUrl = /^turns?:(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/i;

function turnConfiguration(env = process.env) {
  const urls = (env.TURN_URLS ?? '').split(',').map((url) => url.trim()).filter(Boolean);
  const secret = env.TURN_SHARED_SECRET?.trim() ?? '';
  const relayOnly = env.CALL_TURN_RELAY_ONLY === 'true';
  const configured = urls.length > 0 && secret.length >= 32 && urls.every((url) => turnUrl.test(url));
  const invalid = !configured && (urls.length > 0 || Boolean(secret) || relayOnly);

  return {
    credentials(participantId, now = Date.now()) {
      if (invalid) throw new Error('TURN is incompletely configured on the server.');
      if (!configured) return { iceServers: [], iceTransportPolicy: 'all' };
      const expiresAt = Math.floor(now / 1000) + ttlSeconds;
      const username = expiresAt + ':' + participantId;
      const credential = createHmac('sha1', secret).update(username).digest('base64');
      return { iceServers: [{ urls, username, credential }], iceTransportPolicy: relayOnly ? 'relay' : 'all' };
    },
  };
}

module.exports = { turnConfiguration };
