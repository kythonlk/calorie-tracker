import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import { createStore } from '../src/store.js';
import { createMcpHandler } from '../src/mcp.js';
import { createServerHandler } from '../src/server.js';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-tracker-test-'));
  const dataPath = path.join(dir, 'tracker.json');
  const store = createStore(dataPath);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

async function invokeHttp(handler, { method = 'GET', url = '/', body = null } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };

  let statusCode = 200;
  let headers = {};
  const chunks = [];

  const res = {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = hdrs;
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      resolveDone();
    },
  };

  let resolveDone;
  const done = new Promise((r) => {
    resolveDone = r;
  });

  const promise = handler(req, res);
  if (body !== null) {
    req.emit('data', Buffer.from(JSON.stringify(body)));
  }
  req.emit('end');
  await Promise.all([promise, done]);

  const raw = Buffer.concat(chunks).toString('utf8');
  return {
    statusCode,
    headers,
    raw,
    json: () => JSON.parse(raw),
  };
}

test('store CRUD, summary, and goals work', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = store.addEntry({
      name: 'Oatmeal',
      calories: 320,
      protein: 12,
      carbs: 54,
      fat: 6,
      meal: 'breakfast',
      date: '2026-12-07',
    });
    assert.ok(added.id);
    assert.equal(added.calories, 320);

    const updated = store.updateEntry(added.id, { calories: 350, notes: 'with honey' });
    assert.equal(updated.calories, 350);
    assert.equal(updated.notes, 'with honey');

    store.updateGoals({ dailyCalories: 1800 });
    const summary = store.getSummary({ date: '2026-12-07', days: 3 });
    assert.equal(summary.totals.calories, 350);
    assert.equal(summary.remainingCalories, 1450);
    assert.equal(summary.goals.dailyCalories, 1800);
    assert.equal(summary.history.length, 3);

    const removed = store.deleteEntry(added.id);
    assert.equal(removed.id, added.id);
    assert.equal(store.getEntries({ date: '2026-12-07' }).length, 0);
  } finally {
    cleanup();
  }
});

test('MCP connector handles initialize, tools/list, and full food lifecycle', () => {
  const { store, cleanup } = createTempStore();
  try {
    const handle = createMcpHandler(store);

    const init = handle({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(init.result.serverInfo.name, 'calorie-tracker-gemini-connector');

    const list = handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.result.tools.map((t) => t.name);
    assert.deepEqual(names, [
      'view_entries',
      'log_food',
      'update_food',
      'delete_food',
      'get_summary',
      'set_goals',
    ]);

    const logRes = handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'log_food',
        arguments: {
          name: 'Grilled Salmon',
          calories: 480,
          protein: 40,
          meal: 'dinner',
          date: '2026-12-07',
        },
      },
    });
    const logged = JSON.parse(logRes.result.content[0].text).logged;
    assert.equal(logged.name, 'Grilled Salmon');

    const updateRes = handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'update_food',
        arguments: { id: logged.id, calories: 500 },
      },
    });
    const updated = JSON.parse(updateRes.result.content[0].text).updated;
    assert.equal(updated.calories, 500);

    const summaryRes = handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'get_summary',
        arguments: { date: '2026-12-07', days: 7 },
      },
    });
    const summary = JSON.parse(summaryRes.result.content[0].text);
    assert.equal(summary.totals.calories, 500);

    const delRes = handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'delete_food', arguments: { id: logged.id } },
    });
    assert.equal(JSON.parse(delRes.result.content[0].text).deleted.id, logged.id);
  } finally {
    cleanup();
  }
});

test('HTTP server routes work and report connector without API key', async () => {
  const { store, cleanup } = createTempStore();
  try {
    const handler = createServerHandler({ store, getApiKey: () => '' });

    const health = await invokeHttp(handler, { url: '/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().geminiApiKeyConfigured, false);

    const connector = await invokeHttp(handler, { url: '/api/connector' });
    assert.equal(connector.statusCode, 200);
    assert.equal(connector.json().mcp.apiKeyRequired, false);
    assert.equal(connector.json().inAppAiEstimator.configured, false);

    const created = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/entries',
      body: { name: 'Banana', calories: 105, meal: 'snack', date: '2026-12-07' },
    });
    assert.equal(created.statusCode, 201);
    const id = created.json().entry.id;

    const summary = await invokeHttp(handler, {
      url: '/api/summary?date=2026-12-07',
    });
    assert.equal(summary.statusCode, 200);
    assert.equal(summary.json().totals.calories, 105);

    const est = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/gemini/estimate',
      body: { description: 'apple' },
    });
    assert.equal(est.statusCode, 400);
    assert.match(est.json().error, /do NOT need an API key/i);

    const del = await invokeHttp(handler, {
      method: 'DELETE',
      url: `/api/entries/${id}`,
    });
    assert.equal(del.statusCode, 200);

    const html = await invokeHttp(handler, { url: '/' });
    assert.equal(html.statusCode, 200);
    assert.match(html.raw, /Calorie Tracker/);

    const mcpInit = await invokeHttp(handler, {
      method: 'POST',
      url: '/mcp',
      body: { jsonrpc: '2.0', id: 1, method: 'initialize' },
    });
    assert.equal(mcpInit.statusCode, 200);
    assert.equal(mcpInit.json().result.serverInfo.name, 'calorie-tracker-gemini-connector');
  } finally {
    cleanup();
  }
});
