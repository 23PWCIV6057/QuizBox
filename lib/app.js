'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { URL } = require('url');

const { loadState, saveState, getStorageBackendName, IS_VERCEL } = require('./store');
const { generateQrSvg } = require('./qr');
const {
  ADMIN_COOKIE_NAME,
  hashPin,
  verifyPin,
  checkRateLimit,
  recordFailedLogin,
  clearLoginAttempts,
  signAdminSession,
  verifyAdminSession,
  parseCookies,
  buildAdminCookie,
  clearAdminCookie,
  sanitizeText,
  normalizeRollNo,
  escapeWifiField
} = require('./security');
const {
  createQuiz,
  updateQuiz,
  hostQuizSession,
  findSessionByCode,
  findActiveSession,
  joinSession,
  startSession,
  submitStudentAnswer,
  getStudentView,
  getAdminSessionView,
  exportSessionCsv
} = require('./quiz-engine');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY_BYTES = 64 * 1024; // 64 KB cap to protect low-RAM laptops
const DEMO_ACCESS_ENABLED = IS_VERCEL && process.env.QUIZBOX_DISABLE_DEMO !== '1';

const STATIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/admin': { file: 'admin.html', type: 'text/html; charset=utf-8' },
  '/join': { file: 'student.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/home.js': { file: 'home.js', type: 'application/javascript; charset=utf-8' },
  '/admin.js': { file: 'admin.js', type: 'application/javascript; charset=utf-8' },
  '/student.js': { file: 'student.js', type: 'application/javascript; charset=utf-8' }
};

function getLanIps() {
  if (IS_VERCEL) return [];
  const nets = os.networkInterfaces();
  const ips = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push({ iface: name, ip: addr.address });
      }
    }
  }
  // Prefer Ubuntu Hotspot (10.42.0.1) or 192.168.x.x first
  ips.sort((a, b) => {
    const score = (ip) => (ip.startsWith('10.42.') ? 0 : ip.startsWith('192.168.') ? 1 : 2);
    return score(a.ip) - score(b.ip);
  });
  return ips;
}

function setSecurityHeaders(res, isApi = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
  );
  if (isApi) {
    res.setHeader('Cache-Control', 'no-store');
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  setSecurityHeaders(res, true);
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  setSecurityHeaders(res, false);
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    // Support frameworks/runtimes where req.body may already be parsed
    if (req.body && typeof req.body === 'object') {
      return resolve(req.body);
    }
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function isHttpsRequest(req) {
  return (
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(req.socket && req.socket.encrypted) ||
    IS_VERCEL
  );
}

function isAdminAuthenticated(req, state) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[ADMIN_COOKIE_NAME];
  return verifyAdminSession(token, state.sessionSecret);
}

function getStudentByToken(session, token) {
  if (!token || typeof token !== 'string') return null;
  for (const s of Object.values(session.students)) {
    if (s.token === token) return s;
  }
  return null;
}

async function handleRequest(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  const host = req.headers.host || 'localhost:8080';
  const parsedUrl = new URL(req.url || '/', `http://${host}`);
  const rawPath = parsedUrl.searchParams.get('__path') || parsedUrl.pathname;
  const pathname = rawPath.replace(/\/+/g, '/').replace(/\/+$/, '') || '/';

  try {
    // 1. Static pages & assets (including /q/:code short join links)
    if (method === 'GET' || method === 'HEAD') {
      if (STATIC_FILES[pathname]) {
        const entry = STATIC_FILES[pathname];
        const filePath = path.join(PUBLIC_DIR, entry.file);
        const content = method === 'HEAD' ? '' : fs.readFileSync(filePath, 'utf8');
        return sendText(res, 200, content, entry.type);
      }
      if (/^\/q\/[A-Za-z0-9]{2,12}$/.test(pathname)) {
        const content = method === 'HEAD' ? '' : fs.readFileSync(path.join(PUBLIC_DIR, 'student.html'), 'utf8');
        return sendText(res, 200, content, 'text/html; charset=utf-8');
      }
    }

    // 2. Offline QR SVG generator endpoint
    if (method === 'GET' && pathname === '/api/qr') {
      const text = sanitizeText(parsedUrl.searchParams.get('text') || '', 200);
      if (!text) return sendJson(res, 400, { error: 'Missing text parameter.' });
      const svg = generateQrSvg(text);
      return sendText(res, 200, svg, 'image/svg+xml; charset=utf-8', {
        'Cache-Control': 'private, max-age=300'
      });
    }

    const state = await loadState();

    // 3. Public server info (safe subset only)
    if (method === 'GET' && pathname === '/api/info') {
      const active = findActiveSession(state);
      const lanIps = getLanIps();
      const port = process.env.PORT || '8080';
      return sendJson(res, 200, {
        mode: IS_VERCEL ? 'cloud' : 'local',
        storage: getStorageBackendName(),
        demoAccessEnabled: DEMO_ACCESS_ENABLED,
        lanIps,
        port,
        pinConfigured: Boolean(state.adminPin),
        activeSession: active
          ? {
              joinCode: active.joinCode,
              quizTitle: active.quizSnapshot.title,
              className: active.quizSnapshot.className,
              status: active.status
            }
          : null
      });
    }

    // 4. Admin Auth routes
    if (method === 'GET' && pathname === '/api/admin/auth') {
      return sendJson(res, 200, {
        pinConfigured: Boolean(state.adminPin),
        authenticated: isAdminAuthenticated(req, state),
        demoAccessEnabled: DEMO_ACCESS_ENABLED,
        teacherName: state.teacherName || '',
        mode: IS_VERCEL ? 'cloud' : 'local',
        storage: getStorageBackendName(),
        lanIps: getLanIps(),
        port: process.env.PORT || '8080'
      });
    }

    if (method === 'POST' && pathname === '/api/admin/demo-access') {
      if (!DEMO_ACCESS_ENABLED) {
        return sendJson(res, 403, {
          error: 'Judge Demo Access is only enabled in Cloud Preview mode. Offline classroom mode requires the Teacher PIN.'
        });
      }
      const token = signAdminSession(state.sessionSecret);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true, demo: true, teacherName: state.teacherName || 'Guest Judge' },
        { 'Set-Cookie': buildAdminCookie(token, isHttpsRequest(req)) }
      );
    }

    if (method === 'POST' && pathname === '/api/admin/setup-pin') {
      if (state.adminPin) {
        return sendJson(res, 409, { error: 'Admin PIN is already configured. Please log in.' });
      }
      const body = await readJsonBody(req);
      const pin = sanitizeText(String(body.pin || ''), 32);
      const teacherName = sanitizeText(String(body.teacherName || ''), 80);
      if (pin.length < 4) {
        return sendJson(res, 400, { error: 'PIN must be at least 4 characters.' });
      }
      state.adminPin = hashPin(pin);
      if (teacherName) state.teacherName = teacherName;
      await saveState(state, ['meta']);
      const token = signAdminSession(state.sessionSecret);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true, teacherName: state.teacherName || '' },
        { 'Set-Cookie': buildAdminCookie(token, isHttpsRequest(req)) }
      );
    }

    if (method === 'POST' && pathname === '/api/admin/login') {
      if (!state.adminPin) {
        return sendJson(res, 400, { error: 'Admin PIN not set yet.' });
      }
      const ip = getClientIp(req);
      const limit = checkRateLimit(ip);
      if (!limit.allowed) {
        return sendJson(res, 429, {
          error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.`
        });
      }
      const body = await readJsonBody(req);
      const pin = String(body.pin || '');
      if (!verifyPin(pin, state.adminPin)) {
        recordFailedLogin(ip);
        return sendJson(res, 401, { error: 'Incorrect PIN.' });
      }
      clearLoginAttempts(ip);
      const token = signAdminSession(state.sessionSecret);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true },
        { 'Set-Cookie': buildAdminCookie(token, isHttpsRequest(req)) }
      );
    }

    if (method === 'POST' && pathname === '/api/admin/logout') {
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearAdminCookie() });
    }

    // 5. Protected Admin APIs
    if (pathname.startsWith('/api/admin/')) {
      if (!isAdminAuthenticated(req, state)) {
        return sendJson(res, 401, { error: 'Admin authentication required.' });
      }

      if (method === 'POST' && pathname === '/api/admin/profile') {
        const body = await readJsonBody(req);
        const teacherName = sanitizeText(String(body.teacherName || ''), 80);
        if (teacherName.length < 2) {
          return sendJson(res, 400, { error: 'Please enter your name (at least 2 characters).' });
        }
        state.teacherName = teacherName;
        await saveState(state, ['meta']);
        return sendJson(res, 200, { ok: true, teacherName: state.teacherName });
      }

      // Generate Wi-Fi QR #1 purely in memory (never stored on disk!)
      if (method === 'POST' && pathname === '/api/admin/wifi-qr') {
        const body = await readJsonBody(req);
        const ssid = sanitizeText(body.ssid, 64);
        const password = typeof body.password === 'string' ? body.password.slice(0, 64) : '';
        const security = ['WPA', 'WEP', 'nopass'].includes(body.security) ? body.security : 'WPA';
        if (!ssid) return sendJson(res, 400, { error: 'Wi-Fi network name (SSID) is required.' });
        const wifiString =
          security === 'nopass'
            ? `WIFI:T:nopass;S:${escapeWifiField(ssid)};;`
            : `WIFI:T:${security};S:${escapeWifiField(ssid)};P:${escapeWifiField(password)};;`;
        const svg = generateQrSvg(wifiString);
        return sendJson(res, 200, { svg });
      }

      if (method === 'GET' && pathname === '/api/admin/quizzes') {
        const sessions = Object.values(state.sessions)
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((s) => ({
            id: s.id,
            joinCode: s.joinCode,
            quizId: s.quizId,
            quizTitle: s.quizSnapshot.title,
            className: s.quizSnapshot.className,
            status: s.status,
            studentCount: Object.keys(s.students).length,
            createdAt: s.createdAt,
            finishedAt: s.finishedAt
          }));
        return sendJson(res, 200, {
          teacherName: state.teacherName || '',
          quizzes: state.quizzes,
          sessions
        });
      }

      if (method === 'POST' && pathname === '/api/admin/quizzes') {
        const body = await readJsonBody(req);
        const result = createQuiz(state, body);
        if (result.error) return sendJson(res, 400, { error: result.error });
        await saveState(state, [`quiz:${result.quiz.id}`]);
        return sendJson(res, 201, { quiz: result.quiz });
      }

      const quizMatch = pathname.match(/^\/api\/admin\/quizzes\/([a-zA-Z0-9_-]+)$/);
      if (quizMatch) {
        const quizId = quizMatch[1];
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const result = updateQuiz(state, quizId, body);
          if (result.error) return sendJson(res, result.status || 400, { error: result.error });
          await saveState(state, [`quiz:${result.quiz.id}`]);
          return sendJson(res, 200, { quiz: result.quiz });
        }
        if (method === 'DELETE') {
          const idx = state.quizzes.findIndex((q) => q.id === quizId);
          if (idx === -1) return sendJson(res, 404, { error: 'Quiz not found.' });
          state.quizzes.splice(idx, 1);
          await saveState(state, [`quiz:${quizId}`]);
          return sendJson(res, 200, { ok: true });
        }
      }

      const hostMatch = pathname.match(/^\/api\/admin\/quizzes\/([a-zA-Z0-9_-]+)\/host$/);
      if (method === 'POST' && hostMatch) {
        const result = hostQuizSession(state, hostMatch[1]);
        if (result.error) return sendJson(res, result.status || 400, { error: result.error });
        const dirty = [
          `session:${result.session.id}`,
          ...(result.endedSessionIds || []).map((id) => `session:${id}`)
        ];
        await saveState(state, dirty);
        return sendJson(res, 201, { session: getAdminSessionView(result.session) });
      }

      const sessMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)$/);
      if (method === 'GET' && sessMatch) {
        const session = state.sessions[sessMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        const meta = {};
        const view = getAdminSessionView(session, Date.now(), meta);
        if ((meta.dirtyStudents && meta.dirtyStudents.length > 0) || meta.statusChanged) {
          const dirty = (meta.dirtyStudents || []).map((r) => `student:${session.id}:${r}`);
          if (meta.statusChanged) dirty.push(`session:${session.id}`);
          await saveState(state, dirty);
        }
        return sendJson(res, 200, { session: view, lanIps: getLanIps() });
      }

      const startMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/start$/);
      if (method === 'POST' && startMatch) {
        const session = state.sessions[startMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        const result = startSession(session);
        if (result.error) return sendJson(res, 400, { error: result.error });
        const dirty = [
          `session:${session.id}`,
          ...Object.keys(session.students).map((r) => `student:${session.id}:${r}`)
        ];
        await saveState(state, dirty);
        return sendJson(res, 200, { session: getAdminSessionView(session) });
      }

      const endMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/end$/);
      if (method === 'POST' && endMatch) {
        const session = state.sessions[endMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        session.status = 'finished';
        session.finishedAt = session.finishedAt || Date.now();
        await saveState(state, [`session:${session.id}`]);
        return sendJson(res, 200, { session: getAdminSessionView(session) });
      }

      const kickMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/kick$/);
      if (method === 'POST' && kickMatch) {
        const session = state.sessions[kickMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        const body = await readJsonBody(req);
        const rollNo = normalizeRollNo(body.rollNo);
        if (rollNo && session.students[rollNo]) {
          delete session.students[rollNo];
          await saveState(state, [`student:${session.id}:${rollNo}`]);
        }
        return sendJson(res, 200, { session: getAdminSessionView(session) });
      }

      const gradeMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/grade$/);
      if (method === 'POST' && gradeMatch) {
        const session = state.sessions[gradeMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        const body = await readJsonBody(req);
        const rollNo = normalizeRollNo(body.rollNo);
        const questionId = sanitizeText(body.questionId, 40);
        const student = session.students[rollNo];
        if (!student) return sendJson(res, 404, { error: 'Student not found.' });
        if (!student.answers[questionId]) {
          student.answers[questionId] = {
            rawAnswer: null,
            isCorrect: Boolean(body.isCorrect),
            autoGraded: true,
            timedOut: true,
            submittedAt: Date.now()
          };
        } else {
          student.answers[questionId].isCorrect = Boolean(body.isCorrect);
          student.answers[questionId].autoGraded = true;
        }
        await saveState(state, [`student:${session.id}:${rollNo}`]);
        return sendJson(res, 200, { session: getAdminSessionView(session) });
      }

      const csvMatch = pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/export\.csv$/);
      if (method === 'GET' && csvMatch) {
        const session = state.sessions[csvMatch[1]];
        if (!session) return sendJson(res, 404, { error: 'Session not found.' });
        const csv = exportSessionCsv(session);
        const safeName = session.quizSnapshot.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'quiz-results';
        return sendText(res, 200, csv, 'text/csv; charset=utf-8', {
          'Content-Disposition': `attachment; filename="${safeName}-${session.joinCode}.csv"`,
          'Cache-Control': 'no-store'
        });
      }

      return sendJson(res, 404, { error: 'Admin endpoint not found.' });
    }

    // 6. Student APIs (strictly isolated per student token)
    if (method === 'POST' && pathname === '/api/student/join') {
      const body = await readJsonBody(req);
      const session = body.joinCode
        ? findSessionByCode(state, body.joinCode)
        : findActiveSession(state);
      if (!session) {
        return sendJson(res, 404, {
          error: 'No active quiz found for that code. Ask your teacher to click Host Quiz.'
        });
      }
      const existingToken = sanitizeText(body.token || '', 80);
      const result = joinSession(session, body.fullName, body.rollNo, existingToken);
      if (result.error) return sendJson(res, 400, { error: result.error });
      if (!result.reconnected) {
        await saveState(state, [`student:${session.id}:${result.student.rollNo}`]);
      }
      return sendJson(res, 200, {
        token: result.student.token,
        reconnected: result.reconnected,
        view: getStudentView(session, result.student)
      });
    }

    if (method === 'GET' && pathname === '/api/student/state') {
      const code = parsedUrl.searchParams.get('code') || '';
      const token = req.headers['x-student-token'] || '';
      const session = code ? findSessionByCode(state, code) : findActiveSession(state);
      if (!session) return sendJson(res, 404, { error: 'Quiz session not found.' });
      const student = getStudentByToken(session, token);
      if (!student) return sendJson(res, 401, { error: 'Invalid or expired student session.' });
      const prevStatus = session.status;
      const meta = {};
      const view = getStudentView(session, student, Date.now(), meta);
      if (meta.changed || session.status !== prevStatus) {
        const dirty = [`student:${session.id}:${student.rollNo}`];
        if (session.status !== prevStatus) dirty.push(`session:${session.id}`);
        await saveState(state, dirty);
      }
      return sendJson(res, 200, { view });
    }

    if (method === 'POST' && pathname === '/api/student/answer') {
      const token = req.headers['x-student-token'] || '';
      const body = await readJsonBody(req);
      const session = body.joinCode
        ? findSessionByCode(state, body.joinCode)
        : findActiveSession(state);
      if (!session) return sendJson(res, 404, { error: 'Quiz session not found.' });
      const student = getStudentByToken(session, token);
      if (!student) return sendJson(res, 401, { error: 'Invalid or expired student session.' });
      const prevStatus = session.status;
      const result = submitStudentAnswer(session, student, body.questionId, body);
      const dirty = [`student:${session.id}:${student.rollNo}`];
      if (session.status !== prevStatus) dirty.push(`session:${session.id}`);
      await saveState(state, dirty);
      const view = getStudentView(session, student);
      if (result.error && !result.stale) {
        return sendJson(res, 400, { error: result.error, view });
      }
      return sendJson(res, 200, { ok: true, view });
    }

    if (method === 'POST' && pathname === '/api/student/tab-switch') {
      const token = req.headers['x-student-token'] || '';
      const body = await readJsonBody(req);
      const session = body.joinCode
        ? findSessionByCode(state, body.joinCode)
        : findActiveSession(state);
      if (!session) return sendJson(res, 200, { ok: true });
      const student = getStudentByToken(session, token);
      if (student && session.status === 'active' && !student.finishedAt) {
        student.tabSwitches = (student.tabSwitches || 0) + 1;
        await saveState(state, [`student:${session.id}:${student.rollNo}`]);
      }
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'Not found.' });
  } catch (err) {
    if (err && err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { error: 'Request payload too large.' });
    }
    if (err && err.message === 'INVALID_JSON') {
      return sendJson(res, 400, { error: 'Invalid JSON body.' });
    }
    console.error('[QuizBox Error]', err);
    return sendJson(res, 500, { error: 'Internal server error.' });
  }
}

module.exports = { handleRequest, getLanIps };
