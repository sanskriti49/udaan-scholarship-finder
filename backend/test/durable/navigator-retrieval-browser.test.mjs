import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import Scholarship from '../../src/models/Scholarship.js';
import SourceSnapshot from '../../src/models/SourceSnapshot.js';
import { createMongoResearchRepository } from '../../src/agents/navigator/mongoRepository.js';
import { createMongoRunStore } from '../../src/agents/navigator/mongoRunStore.js';
import { createDurableNavigator } from '../../src/agents/navigator/durableNavigator.js';
import { createNavigatorRouter } from '../../src/agents/navigator/http.js';
import { navigatorSemanticIndex } from '../../src/agents/navigator/semanticRuntime.js';
import { calibratedDiscovery } from '../../src/agents/navigator/discoveryPolicy.js';
import { makeEvidence } from '../../src/pipeline/core/evidence.js';
import { FIXTURE_NOW, intentCall, researchFixture } from '../navigatorHelpers.js';

const unit = dimension => Array.from({ length: 384 }, (_, i) => Number(i === dimension));

test('built frontend drives real HTTP and MongoDB with retrieval enabled, disabled, unavailable and abstaining', {
  skip: process.env.NAVIGATOR_TEST_BROWSER !== 'true',
  timeout: 100_000,
}, async () => {
  const uri = /^mongodb:\/\/127\.0\.0\.1:(\d+)\/\?directConnection=true$/.exec(process.env.NAVIGATOR_TEST_MONGO ?? '');
  assert.ok(uri);
  const { chromium } = await import('playwright');
  const dbName = `navigator_browser_retrieval_${randomUUID().replaceAll('-', '')}`;
  await mongoose.connect(`mongodb://127.0.0.1:${uri[1]}/${dbName}`, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 3000 });
  let browser, server;
  try {
    const { scheme, snapshot } = researchFixture();
    const mongo = mongoose.connection.db;
    const oid = text => new mongoose.Types.ObjectId(text);
    await Scholarship.collection.insertOne({ ...scheme, _id: oid(scheme._id) });
    await SourceSnapshot.collection.insertOne({ ...snapshot, _id: oid(snapshot._id) });
    let fail = false, failovers = 0, queryCalls = 0;
    const index = navigatorSemanticIndex(mongo, {
      async query(text) {
        queryCalls++;
        if (fail) throw new Error('Synthetic encoder unavailable');
        return unit(text.includes('bicycle') ? 1 : 0);
      },
      async passages(texts) { return texts.map(() => unit(0)); },
    }, () => failovers++);
    assert.equal((await index.reconcile()).indexed, 1);
    const selectDiscovery = calibratedDiscovery({ feature: 'absolute', cutoff: .5, ranking: { weight: 0 } });
    const store = createMongoRunStore({ db: mongo });
    await store.initialize();
    let agent, searchQuery;
    const provider = { name: 'fixture', model: 'scripted', async complete() {
      return { message: { role: 'assistant', content: null, tool_calls: [intentCall({ searchQuery })] } };
    } };
    const owner = String(oid());
    const app = express(), dist = fileURLToPath(new URL('../../../frontend/dist/', import.meta.url));
    app.use('/api/navigator', createNavigatorRouter({
      getRuntime: () => ({ service: agent, store, ready: () => true }),
      authenticate: (req, res, next) => { req.user = { _id: owner }; next(); },
    }));
    app.use(express.static(dist));
    app.use((req, res) => res.sendFile('index.html', { root: dist }));
    server = await new Promise(resolve => { const bound = app.listen(0, '127.0.0.1', () => resolve(bound)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    for (const mode of ['off', 'on', 'error', 'empty']) {
      if (mode === 'error') {
        const _id = oid();
        const quote = 'Annual family income must not exceed Rs 310000.';
        const updated = { ...snapshot, _id, id: String(_id), text: quote, pages: [],
          textHash: createHash('sha256').update(quote).digest('hex') };
        await SourceSnapshot.collection.insertOne(updated);
        await Scholarship.collection.updateOne({ _id: oid(scheme._id) }, { $set: {
          fieldEvidence: [makeEvidence(updated, quote, { field: 'rules.income' })],
          'rules.0.targetValue': 310000,
        } });
        assert.equal((await index.reconcile()).indexed, 1);
      }
      searchQuery = mode === 'empty' ? 'bicycle' : 'income';
      fail = mode === 'error';
      const repository = createMongoResearchRepository(mode === 'off' ? {} : { semantic: index, selectDiscovery });
      const makeAgent = () => createDurableNavigator({ store, provider, repository,
        config: { enabled: true, maxModelCalls: 1, maxToolCalls: 10, globalDailyLimit: 20, userDailyLimit: 20 }, env: {}, now: () => FIXTURE_NOW });
      agent = makeAgent();
      const context = await browser.newContext();
      context.setDefaultTimeout(12_000);
      await context.addInitScript(id => {
        localStorage.setItem('token', 'fixture-token');
        localStorage.setItem('user', JSON.stringify({ _id: id, name: 'Fixture student' }));
      }, owner);
      await context.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (!url.pathname.startsWith('/api/navigator/')) return route.fulfill({ json: { success: true, data: [], notifications: [], bookmarks: [] } });
        await route.fulfill({ response: await route.fetch({ url: base + url.pathname + url.search }) });
      });
      const page = await context.newPage();
      await page.goto(base + '/navigator/ask');
      await page.getByLabel('Your research question').fill(mode === 'empty' ? 'How can I repair a bicycle?' : 'Research scholarship family income restrictions');
      await page.getByRole('button', { name: 'Start research', exact: true }).click();
      await page.waitForURL('**/navigator/investigation?run=*');
      const saved = page.url(), runId = new URL(saved).searchParams.get('run');
      if (mode !== 'empty') {
        await page.getByRole('button', { name: 'Skip for now' }).waitFor();
        await page.close();
        agent = makeAgent();
        await (await context.newPage()).goto(saved);
        const restored = context.pages()[0];
        await restored.getByRole('button', { name: 'Skip for now' }).click();
        await restored.getByRole('link', { name: 'View your findings' }).click();
        const card = restored.locator('.rp-card').first();
        await card.waitFor();
        await card.locator('.rp-more > summary').click();
        await card.getByRole('button', { name: /^Source 1/ }).click();
        assert.match(await restored.getByRole('dialog').locator('blockquote').textContent(), mode === 'error' ? /310000/ : /300000/);
        if (mode === 'off') assert.equal(queryCalls, 0);
        assert.equal((await agent.get(owner, runId)).plan.entries.length, 1);
      } else {
        await page.getByRole('link', { name: 'View your findings' }).click();
        const result = await agent.get(owner, runId);
        assert.equal(result.plan.outcome, 'insufficient_evidence');
        assert.deepEqual(result.plan.entries, []);
        await page.getByText('This search did not find a suitable scholarship.', { exact: false }).waitFor();
        assert.equal(await page.locator('.rp-card').count(), 0);
      }
      await context.close();
    }
    assert.ok(queryCalls >= 3 && failovers >= 1);
  } finally {
    await browser?.close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
