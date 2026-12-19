const { URL } = require('url');
const { loadRawRecords, cleanRecords, filterRecords, summarizeUsage } = require('../src/data');

const { records: ALL_RECORDS, quality: DATA_QUALITY } = cleanRecords(loadRawRecords());

const META = {
  services: Array.from(new Set(ALL_RECORDS.map((r) => r.service))).sort(),
  regions: Array.from(new Set(ALL_RECORDS.map((r) => r.region))).sort(),
  minDate: ALL_RECORDS.length ? ALL_RECORDS[0].date : '',
  maxDate: ALL_RECORDS.length ? ALL_RECORDS[ALL_RECORDS.length - 1].date : '',
};

module.exports = (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const filters = {
    service: parsedUrl.searchParams.get('service') || '',
    start: parsedUrl.searchParams.get('start') || '',
    end: parsedUrl.searchParams.get('end') || '',
    q: parsedUrl.searchParams.get('q') || '',
  };

  const filtered = filterRecords(ALL_RECORDS, filters);
  const { summary, services, daily, alerts } = summarizeUsage(filtered);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      meta: META,
      filters,
      summary,
      alerts,
      services,
      daily,
      records: filtered,
      dataQuality: DATA_QUALITY,
    })
  );
};
