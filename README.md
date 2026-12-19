# Morning Ops — Service Usage Dashboard

A lightweight full-stack dashboard built for an operations lead's 10-minute morning check across 8 services and 30 days of usage data (`service-usage.json`).

## Run in One Command

Requires **Node.js 20+** (zero external `npm` dependencies).

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000).

## Run Tests

```bash
npm test
```

## What It Shows

- **Proactive "Needs Attention" Alerts**: Automatically compares each service's recent window (last 7 days) against its prior baseline and flags degrading services (e.g., `search` error rate rising from ~0.62% to ~1.68% and p95 latency rising from ~245ms to ~665ms).
- **3 Decision-Driving KPIs**:
  1. **Overall Error Rate** (with total errors / total requests)
  2. **Avg P95 Latency** (computed only over valid non-null readings)
  3. **Total Spend (USD)** (with cost per 1M requests)
- **Filters & Search**: Filter by service, date range (`From`/`To` or `7d`/`14d`/`30d` presets), and free-text search across service, region, and date.
- **Interactive Trend Chart & Service Breakdown**: Switch between Error Rate %, P95 Latency, and Spend over time; click any service row to drill in.

## Data Rough Edges Found & Handled

1. **Exact duplicate record**: `payments-api` on `2026-10-12` appeared twice with identical metrics → deduplicated to a single row.
2. **Service casing collision & missing service-day**: `2026-10-19` contained both `payments-api` and `Payments-API` (whose traffic/latency profile resembles `web-gateway`, which was missing `2026-10-19`) → normalized service names to lowercase, kept the canonical `payments-api` row, quarantined the conflicting `Payments-API` row rather than guessing/relabeling it, and surfaced the gap in the UI's **Data quality** panel.
3. **Negative cost**: `search` on `2026-10-09` had `cost_usd: -130.28` → converted to `null` and excluded from spend totals so total cost isn't understated.
4. **Missing `p95_ms` (`null`)**: `media-resize` (`2026-10-05`) and `auth-api` (`2026-10-15`) had `p95_ms: null` → preserved as `null` and excluded from latency averages instead of treating `null` as `0ms`.

## One Thing I'd Change Next

Add configurable per-service SLO thresholds (e.g., separate latency budgets for `reports` vs `web-gateway`) and a `service-usage.json` ingestion check that alerts upstream when a service-day is missing or collides, rather than relying on static global thresholds.
