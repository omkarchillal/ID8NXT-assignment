const fs = require('fs');
const path = require('path');

/**
 * Load raw records from service-usage.json (or a custom path).
 * @param {string} [filePath]
 * @returns {Array<object>}
 */
function loadRawRecords(filePath = path.join(__dirname, '..', 'service-usage.json')) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Expected service-usage.json to contain a JSON array');
  }
  return parsed;
}

/**
 * Normalize and clean raw service usage records while recording every rough edge handled.
 *
 * Rough edges handled:
 * 1. Service name casing/whitespace inconsistencies (e.g. "Payments-API" -> "payments-api").
 * 2. Exact duplicate (date, service) records -> deduplicated.
 * 3. Conflicting (date, service) collisions after normalization -> keep canonical lowercase
 *    record and quarantine the conflicting row rather than guessing/relabeling.
 * 4. Negative cost_usd values -> converted to null (excluded from spend totals/averages).
 * 5. Missing/null p95_ms values -> preserved as null and excluded from latency averages.
 *
 * @param {Array<object>} rawRecords
 * @returns {{ records: Array<object>, quality: object }}
 */
function cleanRecords(rawRecords) {
  const quality = {
    rawCount: rawRecords.length,
    cleanCount: 0,
    duplicatesRemoved: 0,
    collisionsQuarantined: [],
    negativeCostRecords: [],
    nullLatencyRecords: [],
    missingServiceDays: [],
    notes: [],
  };

  const byKey = new Map();

  for (const row of rawRecords) {
    if (!row || typeof row !== 'object') continue;

    const rawService = String(row.service ?? '').trim();
    const service = rawService.toLowerCase();
    const date = String(row.date ?? '').trim();
    const region = String(row.region ?? '').trim();

    if (!date || !service) continue;

    const requests = Number(row.requests);
    const errors = Number(row.errors);
    const p95_ms = row.p95_ms === null || row.p95_ms === undefined ? null : Number(row.p95_ms);
    let cost_usd = row.cost_usd === null || row.cost_usd === undefined ? null : Number(row.cost_usd);

    if (p95_ms === null || Number.isNaN(p95_ms)) {
      quality.nullLatencyRecords.push({ date, service });
    }

    if (cost_usd !== null && (Number.isNaN(cost_usd) || cost_usd < 0)) {
      quality.negativeCostRecords.push({ date, service, rawCost: row.cost_usd });
      cost_usd = null;
    }

    const normalized = {
      date,
      service,
      region,
      requests: Number.isFinite(requests) && requests >= 0 ? requests : 0,
      errors: Number.isFinite(errors) && errors >= 0 ? errors : 0,
      p95_ms: p95_ms !== null && Number.isFinite(p95_ms) && p95_ms >= 0 ? p95_ms : null,
      cost_usd: cost_usd !== null && Number.isFinite(cost_usd) ? cost_usd : null,
      _rawService: rawService,
    };

    const key = `${date}::${service}`;
    if (!byKey.has(key)) {
      byKey.set(key, normalized);
      continue;
    }

    const existing = byKey.get(key);
    const sameMetrics =
      existing.requests === normalized.requests &&
      existing.errors === normalized.errors &&
      existing.p95_ms === normalized.p95_ms &&
      existing.cost_usd === normalized.cost_usd;

    if (sameMetrics) {
      quality.duplicatesRemoved += 1;
    } else {
      // Prefer the record whose raw service name was already canonical lowercase
      const existingIsCanonical = existing._rawService === existing.service;
      const incomingIsCanonical = normalized._rawService === normalized.service;

      if (!existingIsCanonical && incomingIsCanonical) {
        quality.collisionsQuarantined.push({
          date,
          service: existing._rawService,
          requests: existing.requests,
          p95_ms: existing.p95_ms,
        });
        byKey.set(key, normalized);
      } else {
        quality.collisionsQuarantined.push({
          date,
          service: normalized._rawService,
          requests: normalized.requests,
          p95_ms: normalized.p95_ms,
        });
      }
    }
  }

  const records = Array.from(byKey.values())
    .map(({ _rawService, ...rest }) => rest)
    .sort((a, b) => (a.date === b.date ? a.service.localeCompare(b.service) : a.date.localeCompare(b.date)));

  quality.cleanCount = records.length;

  // Detect missing (date, service) coverage gaps across the observed date range
  const allDates = Array.from(new Set(records.map((r) => r.date))).sort();
  const allServices = Array.from(new Set(records.map((r) => r.service))).sort();
  const presentKeys = new Set(records.map((r) => `${r.date}::${r.service}`));

  for (const d of allDates) {
    for (const s of allServices) {
      if (!presentKeys.has(`${d}::${s}`)) {
        quality.missingServiceDays.push({ date: d, service: s });
      }
    }
  }

  if (quality.duplicatesRemoved > 0) {
    quality.notes.push(`Removed ${quality.duplicatesRemoved} exact duplicate record(s).`);
  }
  if (quality.collisionsQuarantined.length > 0) {
    const items = quality.collisionsQuarantined.map((c) => `${c.service} on ${c.date}`).join(', ');
    quality.notes.push(
      `Normalized service casing and quarantined ${quality.collisionsQuarantined.length} conflicting collision(s) (${items}) instead of guessing/relabeling.`
    );
  }
  if (quality.negativeCostRecords.length > 0) {
    const items = quality.negativeCostRecords.map((c) => `${c.service} on ${c.date} (${c.rawCost})`).join(', ');
    quality.notes.push(`Converted ${quality.negativeCostRecords.length} negative cost value(s) to null (${items}) so spend totals are not understated.`);
  }
  if (quality.nullLatencyRecords.length > 0) {
    quality.notes.push(`Excluded ${quality.nullLatencyRecords.length} null p95_ms reading(s) from latency averages rather than treating null as 0ms.`);
  }
  if (quality.missingServiceDays.length > 0) {
    const items = quality.missingServiceDays.map((m) => `${m.service} on ${m.date}`).join(', ');
    quality.notes.push(`Detected ${quality.missingServiceDays.length} missing service-day gap(s): ${items}.`);
  }

  return { records, quality };
}

/**
 * Filter cleaned records by service, date range, and free-text query.
 */
function filterRecords(records, { service = '', start = '', end = '', q = '' } = {}) {
  const svcFilter = String(service).trim().toLowerCase();
  const startFilter = String(start).trim();
  const endFilter = String(end).trim();
  const query = String(q).trim().toLowerCase();

  return records.filter((r) => {
    if (svcFilter && svcFilter !== 'all' && r.service !== svcFilter) return false;
    if (startFilter && r.date < startFilter) return false;
    if (endFilter && r.date > endFilter) return false;
    if (query) {
      const hay = `${r.date} ${r.service} ${r.region}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

/**
 * Compute aggregate KPIs, per-service summaries, daily series, and proactive degradation alerts.
 */
function summarizeUsage(records) {
  let totalRequests = 0;
  let totalErrors = 0;
  let p95Sum = 0;
  let p95Count = 0;
  let totalCostUsd = 0;
  let costCount = 0;

  const byService = new Map();
  const byDate = new Map();

  for (const r of records) {
    totalRequests += r.requests;
    totalErrors += r.errors;
    if (r.p95_ms !== null) {
      p95Sum += r.p95_ms;
      p95Count += 1;
    }
    if (r.cost_usd !== null) {
      totalCostUsd += r.cost_usd;
      costCount += 1;
    }

    if (!byService.has(r.service)) {
      byService.set(r.service, {
        service: r.service,
        region: r.region,
        days: 0,
        requests: 0,
        errors: 0,
        p95Sum: 0,
        p95Count: 0,
        costUsd: 0,
        costCount: 0,
        rows: [],
      });
    }
    const s = byService.get(r.service);
    s.days += 1;
    s.requests += r.requests;
    s.errors += r.errors;
    if (r.p95_ms !== null) {
      s.p95Sum += r.p95_ms;
      s.p95Count += 1;
    }
    if (r.cost_usd !== null) {
      s.costUsd += r.cost_usd;
      s.costCount += 1;
    }
    s.rows.push(r);

    if (!byDate.has(r.date)) {
      byDate.set(r.date, {
        date: r.date,
        requests: 0,
        errors: 0,
        p95Sum: 0,
        p95Count: 0,
        costUsd: 0,
      });
    }
    const d = byDate.get(r.date);
    d.requests += r.requests;
    d.errors += r.errors;
    if (r.p95_ms !== null) {
      d.p95Sum += r.p95_ms;
      d.p95Count += 1;
    }
    if (r.cost_usd !== null) {
      d.costUsd += r.cost_usd;
    }
  }

  const services = [];
  const alerts = [];

  for (const s of byService.values()) {
    const sorted = s.rows.slice().sort((a, b) => a.date.localeCompare(b.date));
    const errorRatePct = s.requests > 0 ? (s.errors / s.requests) * 100 : 0;
    const avgP95Ms = s.p95Count > 0 ? s.p95Sum / s.p95Count : null;

    // Trend detection: compare recent window (last 7 days or second half) vs baseline (prior days)
    let trend = 'stable';
    let errDeltaPct = 0;
    let p95DeltaMs = 0;
    let p95Ratio = 1;

    if (sorted.length >= 6) {
      const splitIdx = sorted.length >= 14 ? sorted.length - 7 : Math.floor(sorted.length / 2);
      const baseline = sorted.slice(0, splitIdx);
      const recent = sorted.slice(splitIdx);

      const baseReq = baseline.reduce((acc, r) => acc + r.requests, 0);
      const baseErr = baseline.reduce((acc, r) => acc + r.errors, 0);
      const recReq = recent.reduce((acc, r) => acc + r.requests, 0);
      const recErr = recent.reduce((acc, r) => acc + r.errors, 0);

      const baseErrRate = baseReq > 0 ? (baseErr / baseReq) * 100 : 0;
      const recErrRate = recReq > 0 ? (recErr / recReq) * 100 : 0;
      errDeltaPct = recErrRate - baseErrRate;

      const baseP95Rows = baseline.filter((r) => r.p95_ms !== null);
      const recP95Rows = recent.filter((r) => r.p95_ms !== null);
      const baseP95 = baseP95Rows.length ? baseP95Rows.reduce((a, r) => a + r.p95_ms, 0) / baseP95Rows.length : null;
      const recP95 = recP95Rows.length ? recP95Rows.reduce((a, r) => a + r.p95_ms, 0) / recP95Rows.length : null;

      if (baseP95 !== null && recP95 !== null && baseP95 > 0) {
        p95DeltaMs = recP95 - baseP95;
        p95Ratio = recP95 / baseP95;
      }

      const errWorsened = baseErrRate > 0 && recErrRate / baseErrRate >= 1.5 && errDeltaPct >= 0.25;
      const p95Worsened = p95Ratio >= 1.5 && p95DeltaMs >= 50;

      if (errWorsened || p95Worsened) {
        trend = 'degrading';
        const reasons = [];
        if (errWorsened) {
          reasons.push(`error rate rose from ${baseErrRate.toFixed(2)}% to ${recErrRate.toFixed(2)}%`);
        }
        if (p95Worsened) {
          reasons.push(`p95 latency rose from ${Math.round(baseP95)}ms to ${Math.round(recP95)}ms`);
        }
        alerts.push({
          severity: 'high',
          service: s.service,
          region: s.region,
          title: `${s.service} is degrading`,
          detail: reasons.join(' and ') + ` over the last ${recent.length} days.`,
        });
      } else if (errorRatePct >= 0.8 || (avgP95Ms !== null && avgP95Ms >= 500)) {
        trend = 'elevated';
      }
    }

    services.push({
      service: s.service,
      region: s.region,
      days: s.days,
      requests: s.requests,
      errors: s.errors,
      errorRatePct: Number(errorRatePct.toFixed(3)),
      avgP95Ms: avgP95Ms !== null ? Math.round(avgP95Ms) : null,
      totalCostUsd: Number(s.costUsd.toFixed(2)),
      trend,
      errDeltaPct: Number(errDeltaPct.toFixed(3)),
      p95DeltaMs: Math.round(p95DeltaMs),
    });
  }

  // Sort services so degrading/highest error rate appear first for immediate triage
  const trendRank = { degrading: 0, elevated: 1, stable: 2 };
  services.sort((a, b) => {
    if (trendRank[a.trend] !== trendRank[b.trend]) return trendRank[a.trend] - trendRank[b.trend];
    return b.errorRatePct - a.errorRatePct;
  });

  const daily = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      requests: d.requests,
      errors: d.errors,
      errorRatePct: d.requests > 0 ? Number(((d.errors / d.requests) * 100).toFixed(3)) : 0,
      avgP95Ms: d.p95Count > 0 ? Math.round(d.p95Sum / d.p95Count) : null,
      costUsd: Number(d.costUsd.toFixed(2)),
    }));

  const summary = {
    totalRequests,
    totalErrors,
    errorRatePct: totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(3)) : 0,
    avgP95Ms: p95Count > 0 ? Math.round(p95Sum / p95Count) : null,
    totalCostUsd: Number(totalCostUsd.toFixed(2)),
    validCostRecords: costCount,
    validLatencyRecords: p95Count,
    recordCount: records.length,
  };

  return { summary, services, daily, alerts };
}

module.exports = {
  loadRawRecords,
  cleanRecords,
  filterRecords,
  summarizeUsage,
};
