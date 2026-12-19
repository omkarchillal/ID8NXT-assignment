const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRawRecords, cleanRecords, filterRecords, summarizeUsage } = require('../src/data');

test('cleanRecords handles duplicates, casing collisions, negative cost, and null p95_ms', () => {
  const sample = [
    { date: '2026-10-01', service: 'payments-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: 150, cost_usd: 50 },
    // Exact duplicate
    { date: '2026-10-01', service: 'payments-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: 150, cost_usd: 50 },
    // Casing collision on same date with different metrics
    { date: '2026-10-01', service: 'Payments-API', region: 'ap-south-1', requests: 50000, errors: 50, p95_ms: 45, cost_usd: 140 },
    // Negative cost + null latency
    { date: '2026-10-02', service: 'search', region: 'ap-southeast-1', requests: 2000, errors: 20, p95_ms: null, cost_usd: -12.5 },
  ];

  const { records, quality } = cleanRecords(sample);

  assert.equal(records.length, 2);
  assert.equal(quality.duplicatesRemoved, 1);
  assert.equal(quality.collisionsQuarantined.length, 1);
  assert.equal(quality.collisionsQuarantined[0].service, 'Payments-API');
  assert.equal(quality.negativeCostRecords.length, 1);
  assert.equal(quality.nullLatencyRecords.length, 1);

  const searchRow = records.find((r) => r.service === 'search');
  assert.equal(searchRow.cost_usd, null);
  assert.equal(searchRow.p95_ms, null);

  // Missing service-days: 2026-10-01 missing search, 2026-10-02 missing payments-api
  assert.equal(quality.missingServiceDays.length, 2);
});

test('summarizeUsage excludes null latency/cost from averages and detects degrading services', () => {
  const rows = [];
  // 10 baseline days for search: 0.5% error, 200ms p95
  for (let d = 1; d <= 10; d++) {
    rows.push({
      date: `2026-10-${String(d).padStart(2, '0')}`,
      service: 'search',
      region: 'ap-southeast-1',
      requests: 10000,
      errors: 50,
      p95_ms: d === 1 ? null : 200,
      cost_usd: d === 2 ? null : 100,
    });
  }
  // 7 recent days for search: 2.0% error, 600ms p95
  for (let d = 11; d <= 17; d++) {
    rows.push({
      date: `2026-10-${String(d).padStart(2, '0')}`,
      service: 'search',
      region: 'ap-southeast-1',
      requests: 10000,
      errors: 200,
      p95_ms: 600,
      cost_usd: 100,
    });
  }

  const result = summarizeUsage(rows);
  assert.equal(result.summary.validLatencyRecords, 16);
  assert.equal(result.summary.validCostRecords, 16);
  assert.equal(result.summary.totalCostUsd, 1600);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].service, 'search');
  assert.equal(result.services[0].trend, 'degrading');
});

test('filterRecords filters by service, date range, and search query', () => {
  const { records } = cleanRecords(loadRawRecords());
  const filtered = filterRecords(records, {
    service: 'search',
    start: '2026-10-10',
    end: '2026-10-15',
    q: 'ap-southeast-1',
  });
  assert.equal(filtered.length, 6);
  assert.ok(filtered.every((r) => r.service === 'search' && r.date >= '2026-10-10' && r.date <= '2026-10-15'));
});
