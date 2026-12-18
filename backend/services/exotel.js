const hosts = new Set(['api.exotel.com', 'api.in.exotel.com']);
const callSid = /^[a-z0-9]{8,128}$/i;
const statuses = new Set(['queued','in-progress','completed','failed','busy','no-answer','canceled']);

function exotelService(env = process.env, request = fetch) {
  const { EXOTEL_ACCOUNT_SID: account, EXOTEL_API_KEY: key, EXOTEL_API_TOKEN: token,
    EXOTEL_CALLER_ID: callerId, EXOTEL_API_HOST: host = 'api.in.exotel.com' } = env;
  const available = Boolean(account?.trim() && key?.trim() && token?.trim() && callerId?.trim() && hosts.has(host));
  const origin = 'https://' + host;
  const calls = origin + '/v1/Accounts/' + encodeURIComponent(account ?? '') + '/Calls';
  const authorization = 'Basic ' + Buffer.from((key ?? '') + ':' + (token ?? '')).toString('base64');
  const { EXOTEL_SMS_SENDER_ID: sender, EXOTEL_SMS_DLT_ENTITY_ID: entity,
    EXOTEL_SMS_DLT_TEMPLATE_ID: template, EXOTEL_SMS_TEMPLATE_BODY: smsBody } = env;

  async function call(path, params) {
    const response = await request(calls + path, {
      method: params ? 'POST' : 'GET', body: params, redirect: 'error',
      headers: { Authorization: authorization, Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const error = new Error('Exotel returned HTTP ' + response.status);
      error.definitive = response.status >= 400 && response.status < 500 && response.status !== 408;
      throw error;
    }
    const record = (await response.json()).Call;
    if (!record || !callSid.test(record.Sid ?? '') || !statuses.has(record.Status)) throw new Error('Unexpected Exotel response.');
    return record;
  }

  return {
    available,
    smsBody: account && key && token && hosts.has(host) && sender && entity && template ? smsBody?.trim() : undefined,
    async sendSms(to) {
      const response = await request(origin + '/v1/Accounts/' + encodeURIComponent(account) + '/Sms/send.json', {
        method: 'POST', redirect: 'error', headers: { Authorization: authorization, Accept: 'application/json' },
        body: new URLSearchParams({ From: sender, To: to, Body: smsBody.trim(), DltEntityId: entity, DltTemplateId: template }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return response.status >= 400 && response.status < 500 && response.status !== 408 ? 'rejected' : 'unconfirmed';
      const sms = (await response.json()).SMSMessage;
      if (/^(failed|failed-dnd|undelivered|rejected)$/i.test(sms?.Status ?? '')) return 'rejected';
      return sms?.Sid ? 'submitted' : 'unconfirmed';
    },
    connect({ from, to, id }) {
      return call('/connect.json', new URLSearchParams({
        From: from, To: to, CallerId: callerId ?? '', CallType: 'trans',
        Record: 'true', TimeOut: '30', TimeLimit: '3600', CustomField: id,
      }));
    },
    details(sid) {
      if (!callSid.test(sid)) throw new Error('Invalid Exotel call ID.');
      return call('/' + sid + '.json?details=true&RecordingUrlValidity=10');
    },
    async recording(record) {
      const source = record.PreSignedRecordingUrl || record.RecordingUrl;
      if (!source) return null;
      const url = new URL(source);
      const provider = url.origin === origin;
      const storage = /^(?:[a-z0-9.-]+\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/i.test(url.hostname);
      if (url.protocol !== 'https:' || url.port || url.username || url.password || (!provider && !storage)) {
        throw new Error('Unrecognized Exotel recording host.');
      }
      const response = await request(url, {
        headers: provider && !record.PreSignedRecordingUrl ? { Authorization: authorization } : {},
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
      if (!response.ok || !response.body) throw new Error('Exotel recording is unavailable.');
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > 25_000_000) throw new Error('Exotel recording exceeds 25 MB.');
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const audio = Buffer.concat(chunks);
      if (audio.length < 4 || !(audio.toString('ascii', 0, 3) === 'ID3' || (audio[0] === 255 && (audio[1] & 224) === 224))) {
        throw new Error('Exotel did not return an MP3 recording.');
      }
      return audio;
    },
  };
}

module.exports = { exotelService };
