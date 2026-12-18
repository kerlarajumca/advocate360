const { randomUUID } = require('node:crypto');
const { readUpload } = require('../controllers/case-documents');

const maxBytes = 10 * 1024 * 1024;
const maxEmailBytes = 25 * 1024 * 1024;
const api = 'https://gmail.googleapis.com/gmail/v1/users/me/';

function messageDetails(payload) {
  const header = (name) => payload.headers?.find((item) => item.name.toLowerCase() === name)?.value ?? '';
  const subject = header('subject');
  const sender = header('from').trim();
  const email = (/<([^<>]+)>$/.exec(sender)?.[1] ?? sender).toLowerCase();
  const reference = /\[Case ([^\[\]\r\n]{1,180})\]/i.exec(subject)?.[1].trim();
  return { subject, email, reference };
}

function* attachments(part) {
  if (part.filename && part.body?.size > 0 && part.body.size <= maxBytes) yield part;
  for (const child of part.parts ?? []) yield* attachments(child);
}

async function syncGmail(pool, env = process.env, request = fetch) {
  const form = new URLSearchParams({
    client_id: env.GMAIL_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
    refresh_token: env.GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token',
  });
  const token = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!token.ok) throw new Error('Google OAuth refresh failed (HTTP ' + token.status + ').');
  const { access_token: accessToken } = await token.json();
  if (!accessToken) throw new Error('Google returned no access token.');
  async function get(path) {
    const response = await request(api + path, {
      headers: { Authorization: 'Bearer ' + accessToken }, redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error('Gmail request failed (HTTP ' + response.status + ').');
    return response.json();
  }
  const { emailAddress: mailbox } = await get('profile');
  if (!mailbox || mailbox.toLowerCase() !== env.GMAIL_MAILBOX.toLowerCase()) throw new Error('OAuth token does not match GMAIL_MAILBOX.');
  const label = (await get('labels')).labels?.find((item) => item.name === (env.GMAIL_IMPORT_LABEL || 'Advocate 360'));
  if (!label) throw new Error('The configured Gmail label was not found.');
  const result = { imported: 0, review: 0 };
  let pageToken;
  do {
    const query = new URLSearchParams({ labelIds: label.id, q: 'has:attachment', maxResults: '100' });
    if (pageToken) query.set('pageToken', pageToken);
    const page = await get('messages?' + query);
    for (const { id } of page.messages ?? []) {
      const prior = await pool.query('SELECT 1 FROM gmail_case_imports WHERE mailbox=$1 AND message_id=$2', [mailbox, id]);
      if (prior.rowCount) continue;
      const path = 'messages/' + encodeURIComponent(id);
      const { payload, labelIds } = await get(path + '?format=full');
      if (!payload || !labelIds?.includes(label.id)) continue;
      const { subject, email, reference } = messageDetails(payload);
      const match = `SELECT id FROM cases WHERE lower(btrim(details->>'reference'))=lower($1)
        AND lower(btrim(details->>'clientEmail'))=$2 LIMIT 2`;
      const found = reference && email ? (await pool.query(match, [reference, email])).rows : [];
      const files = [];
      let total = 0;
      if (found.length === 1) {
        for (const { filename, body } of attachments(payload)) {
          if (total + body.size > maxEmailBytes || files.length >= 20) break;
          const data = body.attachmentId ? (await get(path + '/attachments/' + encodeURIComponent(body.attachmentId))).data : body.data;
          if (typeof data !== 'string' || data.length > Math.ceil(maxBytes * 4 / 3) + 4) continue;
          const upload = readUpload({ query: { name: filename }, body: Buffer.from(data, 'base64url') });
          if (upload && upload.data.length <= maxBytes && total + upload.data.length <= maxEmailBytes) {
            files.push(upload);
            total += upload.data.length;
          }
        }
      }
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const confirmed = files.length ? (await db.query(match + ' FOR UPDATE', [reference, email])).rows : [];
        const caseId = confirmed.length === 1 && confirmed[0].id === found[0].id ? found[0].id : null;
        const claim = await db.query(`INSERT INTO gmail_case_imports(mailbox,message_id,status,case_id) VALUES($1,$2,$3,$4)
          ON CONFLICT DO NOTHING`, [mailbox, id, caseId ? 'imported' : 'review', caseId]);
        if (claim.rowCount && caseId) {
          for (const file of files) {
            await db.query(`INSERT INTO case_documents(id,case_id,name,mime_type,file_data)
              SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS (
                SELECT 1 FROM case_documents WHERE case_id=$2 AND sha256(file_data)=sha256($5::bytea))`,
              [randomUUID(), caseId, file.name, file.mimeType, file.data]);
          }
          await db.query(`INSERT INTO case_messages(id,case_id,channel,body,status,direction,recipient)
            VALUES($1,$2,'email',$3,'imported','incoming',$4)`,
          [randomUUID(), caseId, ('Subject: ' + subject + '\nFrom: ' + email + '\nAttachments: ' + files.map((file) => file.name).join(', ')).slice(0, 4000), mailbox]);
        }
        await db.query('COMMIT');
        if (claim.rowCount) result[caseId ? 'imported' : 'review']++;
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return result;
}

function startGmailImport(pool, env = process.env) {
  if (!['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'GMAIL_MAILBOX'].every((key) => env[key]?.trim())) return;
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      const { imported, review } = await syncGmail(pool, env);
      if (imported || review) console.info('Gmail import:', { imported, review });
    } catch (error) {
      console.error('Gmail import failed:', error.code ?? error.message);
    } finally {
      running = false;
    }
  }
  const timer = setInterval(run, 120000);
  timer.unref();
  void run();
}

module.exports = { syncGmail, startGmailImport };
