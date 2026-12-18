const { randomUUID } = require('node:crypto');
const { documentRequestEmail, validClientEmail } = require('./document-request-email');

const formatter = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

function hearingText(client, title, hearingAt) {
  return `Dear ${client || 'Client'},\n\nYour case (${title}) is listed for hearing on ${formatter.format(new Date(hearingAt))} IST.\n\nPlease contact our office if additional documents or information are required.\n\nRegards,\nAdvocate 360`;
}

function startHearingReminders(pool, email = documentRequestEmail()) {
  if (!email.canSend) return;
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      const { rows } = await pool.query(`
        WITH due AS (
          SELECT id FROM case_hearing_reminders
          WHERE status='scheduled' AND due_at<=now() AND (lease_until IS NULL OR lease_until<now())
          ORDER BY due_at LIMIT 10 FOR UPDATE SKIP LOCKED
        )
        UPDATE case_hearing_reminders r SET lease_until=now()+interval '5 minutes'
        FROM due WHERE r.id=due.id RETURNING r.id`);
      for (const { id } of rows) {
        const { rows: [job] } = await pool.query(`
          SELECT r.case_id, r.hearing_at, c.details FROM case_hearing_reminders r JOIN cases c ON c.id=r.case_id
          WHERE r.id=$1 AND r.status='scheduled' AND r.hearing_at>now()
            AND c.details->>'nextHearing'=(r.hearing_at AT TIME ZONE 'Asia/Kolkata')::date::text
            AND c.details->>'nextHearingTime'=to_char(r.hearing_at AT TIME ZONE 'Asia/Kolkata','HH24:MI')`, [id]);
        if (!job || !validClientEmail(job.details.clientEmail)) {
          await pool.query("UPDATE case_hearing_reminders SET status='cancelled' WHERE id=$1 AND status='scheduled'", [id]);
          continue;
        }
        const recipient = job.details.clientEmail;
        const body = hearingText(job.details.client, job.details.title, job.hearing_at);
        const status = await email.send({ id, recipient, text: body, subject: 'Hearing reminder from Advocate 360' }).catch(() => 'unconfirmed');
        await pool.query(`
          WITH finished AS (UPDATE case_hearing_reminders SET status=$2 WHERE id=$1 RETURNING case_id)
          INSERT INTO case_messages(id,case_id,channel,body,status,direction,recipient)
          SELECT $1,case_id,'email',$3,$2,'outgoing',$4 FROM finished ON CONFLICT (id) DO NOTHING`,
        [id, status, body, recipient]);
      }
    } catch (error) {
      console.error('Hearing reminder processing failed:', error.code ?? error.name);
    } finally {
      running = false;
    }
  }
  setInterval(run, 30000).unref();
  void run();
}

module.exports = { startHearingReminders };
