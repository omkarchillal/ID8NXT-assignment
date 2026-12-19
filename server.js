const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { loadRawRecords, cleanRecords, filterRecords, summarizeUsage } = require('./src/data');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const { records: ALL_RECORDS, quality: DATA_QUALITY } = cleanRecords(loadRawRecords());

const META = {
  services: Array.from(new Set(ALL_RECORDS.map((r) => r.service))).sort(),
  regions: Array.from(new Set(ALL_RECORDS.map((r) => r.region))).sort(),
  minDate: ALL_RECORDS.length ? ALL_RECORDS[0].date : '',
  maxDate: ALL_RECORDS.length ? ALL_RECORDS[ALL_RECORDS.length - 1].date : '',
};

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function serveStatic(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

function handleRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && parsedUrl.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/usage') {
    const filters = {
      service: parsedUrl.searchParams.get('service') || '',
      start: parsedUrl.searchParams.get('start') || '',
      end: parsedUrl.searchParams.get('end') || '',
      q: parsedUrl.searchParams.get('q') || '',
    };

    const filtered = filterRecords(ALL_RECORDS, filters);
    const { summary, services, daily, alerts } = summarizeUsage(filtered);

    return sendJson(res, 200, {
      meta: META,
      filters,
      summary,
      alerts,
      services,
      daily,
      records: filtered,
      dataQuality: DATA_QUALITY,
    });
  }

  if (req.method === 'GET') {
    return serveStatic(parsedUrl.pathname, res);
  }

  res.writeHead(405);
  res.end('Method Not Allowed');
}

function createServer() {
  return http.createServer(handleRequest);
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`Morning Ops Dashboard running at http://localhost:${PORT}`);
  });
}

handleRequest.createServer = createServer;
module.exports = handleRequest;
