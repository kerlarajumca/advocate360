const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);

async function createPassword() {
  const password = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const digest = await derive(password, salt, 32);
  return { password, hash: salt + ':' + digest.toString('hex') };
}

async function verifyPassword(password, hash) {
  const [salt, expected] = (hash || '00000000000000000000000000000000:' + '0'.repeat(64)).split(':');
  const candidate = await derive(password, salt, 32);
  return timingSafeEqual(candidate, Buffer.from(expected, 'hex')) && Boolean(hash);
}

module.exports = { createPassword, verifyPassword };
