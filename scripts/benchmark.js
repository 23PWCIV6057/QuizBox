'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { handleRequest } = require('../lib/app');
const { LOCAL_DATA_FILE, resetCacheForTest } = require('../lib/store');

const ROOT = path.join(__dirname, '..');

function fileBytes(rel) {
  return fs.statSync(path.join(ROOT, rel)).size;
}

function gzipBytes(rel) {
  return zlib.gzipSync(fs.readFileSync(path.join(ROOT, rel))).length;
}

function req(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const h = Object.assign({}, headers);
    if (payload) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(payload);
    }
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.byteLength(text), json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function main() {
  const sourceFiles = [
    'server.js',
    'api/index.js',
    'lib/app.js',
    'lib/qr.js',
    'lib/quiz-engine.js',
    'lib/security.js',
    'lib/store.js',
    'public/index.html',
    'public/home.js',
    'public/admin.html',
    'public/admin.js',
    'public/student.html',
    'public/student.js',
    'public/styles.css'
  ];

  const totalRaw = sourceFiles.reduce((a, f) => a + fileBytes(f), 0);
  const studentPageRaw = fileBytes('public/student.html') + fileBytes('public/student.js') + fileBytes('public/styles.css');
  const studentPageGz = gzipBytes('public/student.html') + gzipBytes('public/student.js') + gzipBytes('public/styles.css');

  // Stress test: 60 concurrent students joining & answering
  resetCacheForTest(LOCAL_DATA_FILE);
  const server = http.createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const pinRes = await req(port, 'POST', '/api/admin/setup-pin', { pin: '1234' });
    const cookie = pinRes.headers['set-cookie'][0].split(';')[0];
    const qRes = await req(
      port,
      'POST',
      '/api/admin/quizzes',
      {
        title: 'Bench Quiz',
        className: 'CS-101',
        questions: [
          { type: 'mcq', prompt: '2 + 2 = ?', timeLimitSec: 30, options: ['3', '4', '5', '6'], correctIndex: 1 }
        ]
      },
      { Cookie: cookie }
    );
    const hRes = await req(port, 'POST', `/api/admin/quizzes/${qRes.json.quiz.id}/host`, {}, { Cookie: cookie });
    const code = hRes.json.session.joinCode;
    const sessId = hRes.json.session.id;

    const t0 = Date.now();
    const joins = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        req(port, 'POST', '/api/student/join', {
          joinCode: code,
          fullName: `Student ${i + 1}`,
          rollNo: `2026-CS-${String(i + 1).padStart(3, '0')}`
        })
      )
    );
    const joinMs = Date.now() - t0;

    await req(port, 'POST', `/api/admin/sessions/${sessId}/start`, {}, { Cookie: cookie });

    const t1 = Date.now();
    const states = await Promise.all(
      joins.map((j) =>
        req(port, 'GET', `/api/student/state?code=${code}`, null, { 'X-Student-Token': j.json.token })
      )
    );
    const stateMs = Date.now() - t1;
    const avgStateBytes = Math.round(states.reduce((a, s) => a + s.bytes, 0) / states.length);

    const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const heapMb = (process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1);

    console.log('\n=== QuizBox — Lean Machine Award Benchmark ===');
    console.log(`External Dependencies : 0 (Node.js stdlib + Vanilla HTML/CSS/JS)`);
    console.log(`Total App Source Size : ${(totalRaw / 1024).toFixed(1)} KB (${sourceFiles.length} files)`);
    console.log(`Student Page Payload  : ${(studentPageRaw / 1024).toFixed(1)} KB raw / ${(studentPageGz / 1024).toFixed(1)} KB gzipped`);
    console.log(`Question API Payload  : ${avgStateBytes} bytes per question`);
    console.log(`60 Concurrent Joins   : ${joinMs} ms total`);
    console.log(`60 Concurrent Fetches : ${stateMs} ms total`);
    console.log(`Server Memory (RSS)   : ${rssMb} MB (Heap: ${heapMb} MB)`);
    console.log(`Internet Data Needed  : 0 bytes (100% offline LAN/Hotspot)\n`);
  } finally {
    server.close();
    resetCacheForTest(LOCAL_DATA_FILE);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
