const path = require('node:path');
const express = require('express');
const pool = require('./models/database');
const { apiRoutes } = require('./routes/api');
const { startHearingReminders } = require('./services/hearing-reminders');
const { startGmailImport } = require('./services/gmail-import');

const app = express();
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 3000);
const mainPasswordHash = production ? process.env.MAIN_ADVOCATE_PASSWORD_HASH?.trim() : undefined;
if (mainPasswordHash && !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(mainPasswordHash)) {
  throw new Error('MAIN_ADVOCATE_PASSWORD_HASH is invalid.');
}
if (mainPasswordHash) {
  app.set('trust proxy', 'loopback');
  app.use('/api', (request, response, next) =>
    request.secure || request.path === '/health' ? next() : response.sendStatus(403));
}

app.use('/api', apiRoutes(pool, { demo: !production && process.argv.includes('--demo-login'), mainPasswordHash }));

if (production) {
  const frontendDist = path.resolve(__dirname, '../frontend/dist');
  app.use(express.static(frontendDist));
  app.get('/{*route}', (_request, response) => {
    response.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.listen(port, '127.0.0.1', () => {
  console.log(`API listening at http://127.0.0.1:${port}`);
  if ((!production && process.argv.includes('--demo-login')) || mainPasswordHash) {
    startGmailImport(pool);
    startHearingReminders(pool);
  }
});
