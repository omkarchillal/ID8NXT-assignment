const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

test('API serves health, cleaned usage summary, and service filters', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const usageRes = await fetch(`${base}/api/usage`);
    assert.equal(usageRes.status, 200);
    const usage = await usageRes.json();

    assert.equal(usage.meta.services.length, 8);
    assert.equal(usage.records.length, 239);
    assert.ok(usage.alerts.some((a) => a.service === 'search'));
    assert.equal(usage.dataQuality.duplicatesRemoved, 1);
    assert.equal(usage.dataQuality.collisionsQuarantined.length, 1);
    assert.equal(usage.dataQuality.negativeCostRecords.length, 1);
    assert.equal(usage.dataQuality.nullLatencyRecords.length, 2);

    const searchRes = await fetch(`${base}/api/usage?service=search`);
    assert.equal(searchRes.status, 200);
    const searchUsage = await searchRes.json();
    assert.equal(searchUsage.records.length, 30);
    assert.ok(searchUsage.records.every((r) => r.service === 'search'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
