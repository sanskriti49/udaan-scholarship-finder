import test from 'node:test';
import assert from 'node:assert/strict';
import User from '../../src/models/User.js';
import UserProfile from '../../src/models/UserProfile.js';
import Scholarship from '../../src/models/Scholarship.js';
import NotificationPreference from '../../src/models/NotificationPreference.js';
import Notification from '../../src/models/Notification.js';
import NotificationLog from '../../src/models/NotificationLog.js';
import { NotificationService } from '../../src/services/notificationService.js';

for (const [field, operator, targetValue, passes, fails] of [
  ['casteCategory', 'EQ', 'SC', 'SC', 'General'],
  ['cgpa', 'GTE', 8, 9, 6],
  ['percentage', 'GTE', 75, 90, 60],
  ['hasDisability', 'BOOLEAN_MATCH', true, true, false],
]) test(`weekly digest caches cannot reuse another student's ${field} eligibility result`, async t => {
  const page = rows => { const query = { sort: () => query, limit: () => query, select: () => query, lean: async () => rows }; return query; };
  t.mock.method(Notification, 'find', () => page([]));
  t.mock.method(User, 'find', () => page( [{ _id: 'first' }, { _id: 'second' }]));
  t.mock.method(UserProfile, 'find', () => ({ lean: async () => [
    { user: 'first', state: 'Delhi', familyIncome: 100000, [field]: passes },
    { user: 'second', state: 'Delhi', familyIncome: 100000, [field]: fails },
  ] }));
  t.mock.method(Scholarship, 'find', () => ({ lean: async () => [{ _id: 'scheme', title: 'Fixture', rules: [{ id: 'check', field, operator, targetValue }] }] }));
  t.mock.method(NotificationPreference, 'find', () => ({ lean: async () => ['first', 'second'].map(user => ({ user, weeklyDigest: true })) }));
  t.mock.method(NotificationLog, 'create', async () => {});
  const service = new NotificationService(), recipients = [];
  t.mock.method(service, 'createNotification', async (user, payload) => { recipients.push({ user, payload }); return { _id: 'fixture-notice' }; });
  const result = await service.runWeeklyDigest(true);
  assert.equal(result.digestsSent, 1);
  assert.deepEqual(recipients.map(row => row.user), ['first']);
  assert.equal(recipients[0].payload.data.topScholarships[0].id, 'scheme');
});
