'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const { handleRequest } = require('../lib/app');
const { LOCAL_DATA_FILE, resetCacheForTest } = require('../lib/store');

function request(port, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = Object.assign({}, headers);
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  // Clean state before test
  resetCacheForTest(LOCAL_DATA_FILE);

  const server = http.createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    console.log('1. Checking unauthenticated admin isolation...');
    const unauth = await request(port, 'GET', '/api/admin/quizzes');
    assert.strictEqual(unauth.status, 401, 'Admin route must reject unauthenticated access');

    console.log('2. Testing first-run PIN setup & hashed storage (no plaintext PIN)...');
    const setupRes = await request(port, 'POST', '/api/admin/setup-pin', { pin: '7391' });
    assert.strictEqual(setupRes.status, 200);
    const setCookie = setupRes.headers['set-cookie'][0];
    assert.ok(setCookie.includes('HttpOnly'), 'Admin cookie must be HttpOnly');
    const adminCookie = setCookie.split(';')[0];

    const rawDisk = fs.readFileSync(LOCAL_DATA_FILE, 'utf8');
    assert.ok(!rawDisk.includes('"7391"'), 'Plaintext PIN must NEVER be stored on disk');

    // Second setup attempt must be blocked
    const dupSetup = await request(port, 'POST', '/api/admin/setup-pin', { pin: '0000' });
    assert.strictEqual(dupSetup.status, 409);

    // Wrong PIN must fail
    const badLogin = await request(port, 'POST', '/api/admin/login', { pin: '9999' });
    assert.strictEqual(badLogin.status, 401);

    console.log('3. Creating quiz with MCQ + Short Answer + per-question timers...');
    const quizRes = await request(
      port,
      'POST',
      '/api/admin/quizzes',
      {
        title: 'OS Midterm Pop Quiz',
        className: 'BSCS-6B',
        scheduledAt: '2026-12-05T10:00',
        questions: [
          {
            type: 'mcq',
            prompt: 'Which scheduling algorithm can cause starvation?',
            timeLimitSec: 20,
            options: ['Round Robin', 'Priority Scheduling', 'FIFO'],
            correctIndex: 1
          },
          {
            type: 'short',
            prompt: 'Name the command to list files in Linux.',
            timeLimitSec: 30,
            acceptedKeywords: ['ls']
          }
        ]
      },
      { Cookie: adminCookie }
    );
    assert.strictEqual(quizRes.status, 201);
    const quizId = quizRes.json.quiz.id;

    console.log('4. Hosting quiz & verifying offline QR #1 (Wi-Fi) and QR #2 (Join URL)...');
    const hostRes = await request(
      port,
      'POST',
      `/api/admin/quizzes/${quizId}/host`,
      {},
      { Cookie: adminCookie }
    );
    assert.strictEqual(hostRes.status, 201);
    const session = hostRes.json.session;
    const code = session.joinCode;

    const wifiQr = await request(
      port,
      'POST',
      '/api/admin/wifi-qr',
      { ssid: 'QuizBox-Lab', password: 'SecretHotspotPass', security: 'WPA' },
      { Cookie: adminCookie }
    );
    assert.strictEqual(wifiQr.status, 200);
    assert.ok(wifiQr.json.svg.startsWith('<svg'), 'Wi-Fi QR #1 must be valid SVG');

    // Verify Wi-Fi password was NOT written to disk
    const diskAfterWifi = fs.readFileSync(LOCAL_DATA_FILE, 'utf8');
    assert.ok(!diskAfterWifi.includes('SecretHotspotPass'), 'Wi-Fi password must NEVER be saved to disk');

    const joinQr = await request(port, 'GET', `/api/qr?text=${encodeURIComponent(`http://10.42.0.1:8080/q/${code}`)}`);
    assert.strictEqual(joinQr.status, 200);
    assert.ok(joinQr.text.startsWith('<svg'), 'Join QR #2 must be valid SVG');

    console.log('5. Students joining waiting room & verifying waiting-room lock...');
    const s1Join = await request(port, 'POST', '/api/student/join', {
      joinCode: code,
      fullName: 'Ayesha Khan',
      rollNo: '2023-CS-01'
    });
    assert.strictEqual(s1Join.status, 200);
    assert.strictEqual(s1Join.json.view.state, 'waiting', 'Questions must stay hidden before Start');
    assert.strictEqual(s1Join.json.view.question, undefined);

    // Duplicate roll number without token must be rejected
    const dupJoin = await request(port, 'POST', '/api/student/join', {
      joinCode: code,
      fullName: 'Imposter',
      rollNo: '2023-cs-01'
    });
    assert.strictEqual(dupJoin.status, 400);

    // Reconnect with valid token succeeds
    const reconn = await request(port, 'POST', '/api/student/join', {
      joinCode: code,
      fullName: 'Ayesha Khan',
      rollNo: '2023-CS-01',
      token: s1Join.json.token
    });
    assert.strictEqual(reconn.status, 200);
    assert.strictEqual(reconn.json.reconnected, true);

    // Second student with Excel formula-injection payload in name to test CSV safety!
    const s2Join = await request(port, 'POST', '/api/student/join', {
      joinCode: code,
      fullName: '=HYPERLINK("http://evil")',
      rollNo: '2023-CS-02'
    });
    assert.strictEqual(s2Join.status, 200);

    console.log('6. Starting quiz & verifying strict answer-key & peer data isolation...');
    const startRes = await request(
      port,
      'POST',
      `/api/admin/sessions/${session.id}/start`,
      {},
      { Cookie: adminCookie }
    );
    assert.strictEqual(startRes.status, 200);

    const s1State = await request(port, 'GET', `/api/student/state?code=${code}`, null, {
      'X-Student-Token': s1Join.json.token
    });
    assert.strictEqual(s1State.status, 200);
    assert.strictEqual(s1State.json.view.state, 'question');
    const rawViewText = JSON.stringify(s1State.json.view);
    assert.ok(!rawViewText.includes('correctIndex'), 'Answer key must NEVER leak to students');
    assert.ok(!rawViewText.includes('acceptedKeywords'), 'Short answer keywords must NEVER leak');
    assert.ok(!rawViewText.includes('2023-CS-02'), 'Other students data must NEVER leak');

    console.log('7. Completing quiz for both students & checking auto-finish + Top 5 leaderboard...');
    async function finishStudent(token, answerMcqCorrectly) {
      let state = (
        await request(port, 'GET', `/api/student/state?code=${code}`, null, {
          'X-Student-Token': token
        })
      ).json.view;

      while (state.state === 'question') {
        const q = state.question;
        let payload;
        if (q.type === 'mcq') {
          const correctIdx = q.options.indexOf('Priority Scheduling');
          const wrongIdx = q.options.findIndex((o) => o !== 'Priority Scheduling');
          payload = {
            joinCode: code,
            questionId: q.id,
            optionIndex: answerMcqCorrectly ? correctIdx : wrongIdx
          };
        } else {
          payload = {
            joinCode: code,
            questionId: q.id,
            text: answerMcqCorrectly ? 'ls -la' : 'cd'
          };
        }
        const ansRes = await request(port, 'POST', '/api/student/answer', payload, {
          'X-Student-Token': token
        });
        assert.strictEqual(ansRes.status, 200);
        state = ansRes.json.view;
      }
      return state;
    }

    const s1Final = await finishStudent(s1Join.json.token, true);
    assert.strictEqual(s1Final.state, 'submitted', 'First finisher waits until quiz ends');

    const s2Final = await finishStudent(s2Join.json.token, false);
    assert.strictEqual(s2Final.state, 'results', 'Auto-finishes when all students finish');
    assert.strictEqual(s2Final.leaderboard[0].rollNo, '2023-CS-01');
    assert.strictEqual(s2Final.leaderboard[0].score, 2);
    assert.strictEqual(s2Final.leaderboard[1].score, 0);

    console.log('8. Verifying Excel-ready CSV export & formula-injection neutralization...');
    const csvRes = await request(
      port,
      'GET',
      `/api/admin/sessions/${session.id}/export.csv`,
      null,
      { Cookie: adminCookie }
    );
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.text.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Excel');
    assert.ok(csvRes.text.includes("'=HYPERLINK"), 'Excel formula injection must be neutralized');

    console.log('\nALL SECURITY & END-TO-END TESTS PASSED!\n');
  } finally {
    server.close();
    resetCacheForTest(LOCAL_DATA_FILE);
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
