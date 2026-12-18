const validClientEmail = (value) => typeof value === 'string' && value.length <= 254
  && /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);

function documentRequestEmail(env = process.env, request = fetch) {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.DOCUMENT_REQUEST_EMAIL_FROM?.trim();
  const replyTo = env.GMAIL_MAILBOX?.trim();
  let portal;
  try {
    const base = new URL(env.PUBLIC_PORTAL_URL);
    if (base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash) portal = base;
  } catch {}
  return {
    available: Boolean(portal && key && from),
    canSend: Boolean(key && from),
    link(caseId) {
      if (!portal) return null;
      const url = new URL(portal);
      url.hash = `company-cases/${caseId}/documents`;
      return url.href;
    },
    async send({ id, recipient, text, subject = 'Document upload request from Advocate 360' }) {
      const response = await request('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': id },
        body: JSON.stringify({ from, to: [recipient], subject, text,
          ...(validClientEmail(replyTo) ? { reply_to: replyTo } : {}) }),
      });
      if (response.ok && (await response.json()).id) return 'submitted';
      return response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
        ? 'rejected' : 'unconfirmed';
    },
  };
}

module.exports = { documentRequestEmail, validClientEmail };
