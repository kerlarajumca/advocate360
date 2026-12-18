const { randomUUID } = require('node:crypto');
const { documentRequestEmail, validClientEmail } = require('../services/document-request-email');

function hearingReminders(pool, email = documentRequestEmail()) {
  return {
    async get(request, response) {
      const { rows } = await pool.query(`
        SELECT r.days, r.status, r.due_at AS "dueAt" FROM case_hearing_reminders r JOIN cases c ON c.id=r.case_id
        WHERE c.id=$1 AND r.status<>'cancelled'
          AND c.details->>'nextHearing'=(r.hearing_at AT TIME ZONE 'Asia/Kolkata')::date::text
          AND c.details->>'nextHearingTime'=to_char(r.hearing_at AT TIME ZONE 'Asia/Kolkata','HH24:MI')
        ORDER BY r.due_at`, [request.params.id]);
      return response.set('Cache-Control', 'no-store').json({ emailAvailable: email.canSend, reminders: rows });
    },
    async save(request, response) {
      const { date, time, offsets } = request.body ?? {};
      if (typeof date !== 'string' || typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)
        || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Array.isArray(offsets) || offsets.length > 3
        || offsets.some((day) => ![0, 1, 3].includes(day)) || new Set(offsets).size !== offsets.length) {
        return response.status(400).json({ error: 'Choose a hearing date, time, and valid reminder options.' });
      }
      const calendar = new Date(date + 'T00:00:00Z');
      const hearing = new Date(date + 'T' + time + ':00+05:30');
      if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== date || hearing.getTime() <= Date.now()) {
        return response.status(400).json({ error: 'Choose a future hearing date and time.' });
      }
      const reader = request.caseReader;
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const id = request.params.id;
        const { rows: [record] } = await db.query(`SELECT details FROM cases WHERE id=$1
          AND ($2::boolean OR advocate_id=$3 OR clerk_id=$4) FOR UPDATE`,
        [id, !reader, reader?.advocateId ?? null, reader?.role === 'clerk' ? reader.userId : null]);
        if (!record || (offsets.length && (!email.canSend || !validClientEmail(record.details.clientEmail)))) {
          await db.query('ROLLBACK');
          return record ? response.status(409).json({ error: 'Set up email delivery and save a client email before scheduling notifications.' }) : response.sendStatus(404);
        }
        await db.query(`UPDATE cases SET details=details || jsonb_build_object('nextHearing',$2::text,'nextHearingTime',$3::text) WHERE id=$1`, [id, date, time]);
        await db.query(`UPDATE case_hearing_reminders SET status='cancelled' WHERE case_id=$1 AND status='scheduled'
          AND (hearing_at<>$2 OR NOT (days=ANY($3::int[])))`, [id, hearing, offsets]);
        for (const days of offsets) {
          const due = new Date(days ? hearing.getTime() - days * 86400000 : Date.now());
          if (days && due.getTime() <= Date.now()) continue;
          await db.query(`INSERT INTO case_hearing_reminders(id,case_id,hearing_at,due_at,days) VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(case_id,hearing_at,days) DO UPDATE SET due_at=EXCLUDED.due_at,status='scheduled',lease_until=NULL
            WHERE case_hearing_reminders.status='cancelled'`, [randomUUID(), id, hearing, due, days]);
        }
        await db.query('COMMIT');
        return response.json({ nextHearing: date, nextHearingTime: time });
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    },
  };
}

module.exports = { hearingReminders };
