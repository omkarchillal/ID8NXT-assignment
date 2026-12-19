const state = {
  service: '',
  start: '',
  end: '',
  q: '',
  metric: 'errorRatePct',
  showRecords: false,
  data: null,
};

const els = {
  dateBadge: document.getElementById('date-window-badge'),
  qualityToggle: document.getElementById('quality-toggle'),
  qualityPanel: document.getElementById('quality-panel'),
  qualityClose: document.getElementById('quality-close'),
  qualityList: document.getElementById('quality-list'),
  alertsSection: document.getElementById('alerts-section'),
  serviceFilter: document.getElementById('service-filter'),
  startDate: document.getElementById('start-date'),
  endDate: document.getElementById('end-date'),
  searchInput: document.getElementById('search-input'),
  resetBtn: document.getElementById('reset-filters'),
  kpiErrorRate: document.getElementById('kpi-error-rate'),
  kpiErrorSub: document.getElementById('kpi-error-sub'),
  kpiP95: document.getElementById('kpi-p95'),
  kpiP95Sub: document.getElementById('kpi-p95-sub'),
  kpiCost: document.getElementById('kpi-cost'),
  kpiCostSub: document.getElementById('kpi-cost-sub'),
  trendChart: document.getElementById('trend-chart'),
  chartTooltip: document.getElementById('chart-tooltip'),
  servicesTbody: document.getElementById('services-tbody'),
  serviceCountBadge: document.getElementById('service-count-badge'),
  toggleRecords: document.getElementById('toggle-records'),
  recordsWrap: document.getElementById('records-wrap'),
  recordsTbody: document.getElementById('records-tbody'),
};

function fmtInt(n) {
  return Number(n).toLocaleString('en-US');
}

function fmtUsd(n) {
  return `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function fetchUsage() {
  const params = new URLSearchParams();
  if (state.service) params.set('service', state.service);
  if (state.start) params.set('start', state.start);
  if (state.end) params.set('end', state.end);
  if (state.q) params.set('q', state.q);

  const res = await fetch(`/api/usage?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to load usage data');
  state.data = await res.json();
  render();
}

function initFiltersFromMeta(meta) {
  if (els.serviceFilter.options.length <= 1) {
    for (const svc of meta.services) {
      const opt = document.createElement('option');
      opt.value = svc;
      opt.textContent = svc;
      els.serviceFilter.appendChild(opt);
    }
  }
  if (!els.startDate.value) els.startDate.value = meta.minDate;
  if (!els.endDate.value) els.endDate.value = meta.maxDate;
  els.startDate.min = meta.minDate;
  els.startDate.max = meta.maxDate;
  els.endDate.min = meta.minDate;
  els.endDate.max = meta.maxDate;
}

function renderQuality(quality) {
  const issueCount =
    quality.duplicatesRemoved +
    quality.collisionsQuarantined.length +
    quality.negativeCostRecords.length +
    quality.nullLatencyRecords.length +
    quality.missingServiceDays.length;

  els.qualityToggle.textContent = `Data quality: ${issueCount} edge cases handled`;
  els.qualityList.innerHTML = '';
  for (const note of quality.notes) {
    const li = document.createElement('li');
    li.textContent = note;
    els.qualityList.appendChild(li);
  }
}

function renderAlerts(alerts) {
  els.alertsSection.innerHTML = '';
  if (!alerts.length) {
    els.alertsSection.classList.add('hidden');
    return;
  }
  els.alertsSection.classList.remove('hidden');

  for (const alert of alerts) {
    const card = document.createElement('div');
    card.className = 'alert-banner';

    const left = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'alert-title';
    title.textContent = `Needs Attention: ${alert.title}`;
    const detail = document.createElement('div');
    detail.className = 'alert-detail';
    detail.textContent = alert.detail;
    left.append(title, detail);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-inspect';
    btn.textContent = state.service === alert.service ? 'Showing service' : `Inspect ${alert.service}`;
    btn.addEventListener('click', () => {
      state.service = alert.service;
      els.serviceFilter.value = alert.service;
      fetchUsage();
    });

    card.append(left, btn);
    els.alertsSection.appendChild(card);
  }
}

function renderKpis(summary) {
  els.kpiErrorRate.textContent = `${summary.errorRatePct.toFixed(2)}%`;
  els.kpiErrorSub.textContent = `${fmtInt(summary.totalErrors)} errors across ${fmtInt(summary.totalRequests)} requests`;

  els.kpiP95.textContent = summary.avgP95Ms !== null ? `${summary.avgP95Ms} ms` : 'N/A';
  els.kpiP95Sub.textContent = `${summary.validLatencyRecords} of ${summary.recordCount} records with valid p95`;

  els.kpiCost.textContent = fmtUsd(summary.totalCostUsd);
  const perMillion = summary.totalRequests > 0 ? (summary.totalCostUsd / summary.totalRequests) * 1_000_000 : 0;
  els.kpiCostSub.textContent = `${fmtUsd(perMillion)} per 1M requests (${summary.validCostRecords} valid days)`;
}

function renderChart(daily) {
  const svg = els.trendChart;
  svg.innerHTML = '';

  const points = daily.filter((d) => d[state.metric] !== null && d[state.metric] !== undefined);
  if (!points.length) {
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', '410');
    text.setAttribute('y', '110');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('fill', '#939db0');
    text.textContent = 'No data points for current filters';
    svg.appendChild(text);
    return;
  }

  const W = 820;
  const H = 220;
  const padL = 46;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = points.map((p) => p[state.metric]);
  const maxVal = Math.max(...vals, 0.01);
  const minVal = 0;

  // Grid lines
  for (let i = 0; i <= 3; i++) {
    const y = padT + (plotH * i) / 3;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', padL);
    line.setAttribute('x2', W - padR);
    line.setAttribute('y1', y);
    line.setAttribute('y2', y);
    line.setAttribute('stroke', '#262c3a');
    line.setAttribute('stroke-dasharray', '3 3');
    svg.appendChild(line);

    const val = maxVal - ((maxVal - minVal) * i) / 3;
    const lbl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    lbl.setAttribute('x', padL - 6);
    lbl.setAttribute('y', y + 4);
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('font-size', '10');
    lbl.setAttribute('fill', '#939db0');
    lbl.textContent = state.metric === 'errorRatePct' ? `${val.toFixed(1)}%` : state.metric === 'costUsd' ? `$${Math.round(val)}` : `${Math.round(val)}`;
    svg.appendChild(lbl);
  }

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
    const y = padT + plotH - ((p[state.metric] - minVal) / (maxVal - minVal)) * plotH;
    return { x, y, point: p };
  });

  const dPath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', dPath);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', state.metric === 'errorRatePct' ? '#f87171' : '#60a5fa');
  path.setAttribute('stroke-width', '2.5');
  svg.appendChild(path);

  // X-axis first, middle, last labels
  const labelIndices = Array.from(new Set([0, Math.floor((coords.length - 1) / 2), coords.length - 1]));
  for (const idx of labelIndices) {
    const c = coords[idx];
    const lbl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    lbl.setAttribute('x', c.x);
    lbl.setAttribute('y', H - 8);
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('font-size', '10');
    lbl.setAttribute('fill', '#939db0');
    lbl.textContent = c.point.date.slice(5);
    svg.appendChild(lbl);
  }

  // Hover dots
  for (const c of coords) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', c.x);
    circle.setAttribute('cy', c.y);
    circle.setAttribute('r', '4');
    circle.setAttribute('fill', state.metric === 'errorRatePct' ? '#f87171' : '#60a5fa');
    circle.style.cursor = 'pointer';

    circle.addEventListener('mouseenter', () => {
      const valStr =
        state.metric === 'errorRatePct'
          ? `${c.point.errorRatePct.toFixed(2)}%`
          : state.metric === 'costUsd'
          ? fmtUsd(c.point.costUsd)
          : `${c.point.avgP95Ms} ms`;
      els.chartTooltip.textContent = `${c.point.date}: ${valStr}`;
      els.chartTooltip.style.left = `${(c.x / W) * 100}%`;
      els.chartTooltip.style.top = `${(c.y / H) * 100}%`;
      els.chartTooltip.classList.remove('hidden');
    });

    circle.addEventListener('mouseleave', () => {
      els.chartTooltip.classList.add('hidden');
    });

    svg.appendChild(circle);
  }
}

function renderServices(services) {
  els.serviceCountBadge.textContent = `${services.length} service${services.length === 1 ? '' : 's'}`;
  els.servicesTbody.innerHTML = '';

  if (!services.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="8" class="na-text">No services match current filters.</td>`;
    els.servicesTbody.appendChild(tr);
    return;
  }

  for (const s of services) {
    const tr = document.createElement('tr');
    tr.className = 'clickable';
    tr.title = `Click to filter by ${s.service}`;
    tr.addEventListener('click', () => {
      state.service = state.service === s.service ? '' : s.service;
      els.serviceFilter.value = state.service;
      fetchUsage();
    });

    tr.innerHTML = `
      <td><strong>${s.service}</strong></td>
      <td>${s.region}</td>
      <td><span class="status-badge status-${s.trend}">${s.trend}</span></td>
      <td class="num">${fmtInt(s.requests)}</td>
      <td class="num">${fmtInt(s.errors)}</td>
      <td class="num">${s.errorRatePct.toFixed(2)}%</td>
      <td class="num">${s.avgP95Ms !== null ? `${s.avgP95Ms} ms` : '<span class="na-text">N/A</span>'}</td>
      <td class="num">${fmtUsd(s.totalCostUsd)}</td>
    `;
    els.servicesTbody.appendChild(tr);
  }
}

function renderRecords(records) {
  els.recordsTbody.innerHTML = '';
  const recentFirst = records.slice().reverse();
  for (const r of recentFirst) {
    const errRate = r.requests > 0 ? ((r.errors / r.requests) * 100).toFixed(2) : '0.00';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${r.date}</td>
      <td>${r.service}</td>
      <td>${r.region}</td>
      <td class="num">${fmtInt(r.requests)}</td>
      <td class="num">${fmtInt(r.errors)}</td>
      <td class="num">${errRate}%</td>
      <td class="num">${r.p95_ms !== null ? r.p95_ms : '<span class="na-text">N/A</span>'}</td>
      <td class="num">${r.cost_usd !== null ? fmtUsd(r.cost_usd) : '<span class="na-text">N/A</span>'}</td>
    `;
    els.recordsTbody.appendChild(tr);
  }
}

function render() {
  const { meta, summary, alerts, services, daily, records, dataQuality } = state.data;
  initFiltersFromMeta(meta);

  const activeStart = state.start || meta.minDate;
  const activeEnd = state.end || meta.maxDate;
  els.dateBadge.textContent = `${activeStart} → ${activeEnd}`;

  renderQuality(dataQuality);
  renderAlerts(alerts);
  renderKpis(summary);
  renderChart(daily);
  renderServices(services);
  renderRecords(records);
}

// Event listeners
els.qualityToggle.addEventListener('click', () => {
  const isHidden = els.qualityPanel.classList.toggle('hidden');
  els.qualityToggle.setAttribute('aria-expanded', String(!isHidden));
});
els.qualityClose.addEventListener('click', () => {
  els.qualityPanel.classList.add('hidden');
  els.qualityToggle.setAttribute('aria-expanded', 'false');
});

els.serviceFilter.addEventListener('change', (e) => {
  state.service = e.target.value;
  fetchUsage();
});

els.startDate.addEventListener('change', (e) => {
  state.start = e.target.value;
  document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
  fetchUsage();
});

els.endDate.addEventListener('change', (e) => {
  state.end = e.target.value;
  document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
  fetchUsage();
});

let searchTimer = null;
els.searchInput.addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value;
    fetchUsage();
  }, 180);
});

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.data) return;
    const days = Number(btn.dataset.days);
    const maxD = new Date(`${state.data.meta.maxDate}T00:00:00Z`);
    const startD = new Date(maxD);
    startD.setUTCDate(startD.getUTCDate() - (days - 1));
    const startStr = startD.toISOString().slice(0, 10);
    const clamped = startStr < state.data.meta.minDate ? state.data.meta.minDate : startStr;

    state.start = clamped;
    state.end = state.data.meta.maxDate;
    els.startDate.value = clamped;
    els.endDate.value = state.data.meta.maxDate;

    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    fetchUsage();
  });
});

els.resetBtn.addEventListener('click', () => {
  if (!state.data) return;
  state.service = '';
  state.start = '';
  state.end = '';
  state.q = '';
  els.serviceFilter.value = '';
  els.startDate.value = state.data.meta.minDate;
  els.endDate.value = state.data.meta.maxDate;
  els.searchInput.value = '';
  document.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('active', b.dataset.days === '30'));
  fetchUsage();
});

document.querySelectorAll('.metric-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.metric = tab.dataset.metric;
    document.querySelectorAll('.metric-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    if (state.data) renderChart(state.data.daily);
  });
});

els.toggleRecords.addEventListener('click', () => {
  state.showRecords = !state.showRecords;
  els.recordsWrap.classList.toggle('hidden', !state.showRecords);
  els.toggleRecords.textContent = state.showRecords ? 'Hide records' : 'Show records';
});

fetchUsage().catch((err) => {
  console.error(err);
  els.dateBadge.textContent = 'Error loading data';
});
