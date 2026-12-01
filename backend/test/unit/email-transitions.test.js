import test from 'node:test';
import assert from 'node:assert/strict';
import { emailService } from '../../src/services/emailService.js';
import NotificationLog from '../../src/models/NotificationLog.js';

test('unconfigured production email cannot produce a successful simulated receipt; configured delivery still sends', async t => {
  const previous = { mode: process.env.NODE_ENV, host: process.env.SMTP_HOST, configured: emailService.isConfigured, transporter: emailService.transporter };
  t.after(() => {
    for (const [key, value] of [['NODE_ENV', previous.mode], ['SMTP_HOST', previous.host]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    emailService.isConfigured = previous.configured; emailService.transporter = previous.transporter;
  });
  process.env.NODE_ENV = 'production'; delete process.env.SMTP_HOST;
  emailService.isConfigured = false; emailService.transporter = null;
  const logs = t.mock.method(NotificationLog, 'create', async () => {});
  const input = { to: 'fixture@example.invalid', type: 'SYSTEM', data: { title: 'Fixture', message: 'Offline fixture' } };
  const unavailable = await emailService.sendEmail(input);
  assert.equal(unavailable.success, false); assert.equal(logs.mock.callCount(), 0);
  let sends = 0;
  emailService.isConfigured = true; emailService.transporter = { sendMail: async () => { sends++; return { messageId: 'synthetic-smtp-receipt' }; } };
  assert.deepEqual(await emailService.sendEmail(input), { success: true, messageId: 'synthetic-smtp-receipt' });
  assert.equal(sends, 1); assert.equal(logs.mock.calls[0].arguments[0].status, 'SUCCESS');
});
