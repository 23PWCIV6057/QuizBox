'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IS_VERCEL = Boolean(process.env.VERCEL);
const LOCAL_DATA_DIR = IS_VERCEL ? '/tmp/quizbox-data' : path.join(__dirname, '..', 'data');
const LOCAL_DATA_FILE = path.join(LOCAL_DATA_DIR, 'quizbox.json');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_API_KEY = process.env.SUPABASE_API_KEY || '';
const QUIZBOX_SECRET = process.env.QUIZBOX_SECRET || '';

const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const REMOTE_KEY = 'quizbox:state:v1';

const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_API_KEY && QUIZBOX_SECRET);
const USE_UPSTASH = Boolean(!USE_SUPABASE && UPSTASH_URL && UPSTASH_TOKEN);

function getStorageBackendName() {
  if (USE_SUPABASE) return 'supabase';
  if (USE_UPSTASH) return 'upstash';
  return IS_VERCEL ? 'ephemeral-tmp' : 'local-disk';
}

function createInitialState() {
  return {
    version: 1,
    sessionSecret: QUIZBOX_SECRET || crypto.randomBytes(32).toString('hex'),
    adminPin: null, // { salt, hash } — never hardcoded!
    teacherName: '',
    quizzes: [],
    sessions: {} // sessionId -> session object
  };
}

let cachedState = null;

function ensureDir() {
  if (!fs.existsSync(LOCAL_DATA_DIR)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  }
}

// ---- Supabase Atomic KV RPC Backend (0 external deps, ACID Postgres) ----
async function supabaseRpc(fnName, payload) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_API_KEY,
      Authorization: `Bearer ${SUPABASE_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase RPC ${fnName} failed (${res.status}): ${errText}`);
  }
  return res.json();
}

function rowsToState(rows) {
  const state = createInitialState();
  const quizzesMap = new Map();
  const sessionsMap = new Map();
  const studentsBySession = new Map();

  for (const row of rows || []) {
    if (!row || !row.k || !row.v || row.v._deleted) continue;
    const { k, v } = row;
    if (k === 'meta') {
      state.version = v.version || 1;
      state.sessionSecret = QUIZBOX_SECRET || v.sessionSecret || state.sessionSecret;
      state.adminPin = v.adminPin || null;
      state.teacherName = typeof v.teacherName === 'string' ? v.teacherName : '';
    } else if (k.startsWith('quiz:')) {
      quizzesMap.set(k.slice(5), v);
    } else if (k.startsWith('session:')) {
      const sid = k.slice(8);
      sessionsMap.set(sid, { ...v, students: {} });
    } else if (k.startsWith('student:')) {
      const rest = k.slice(8);
      const sep = rest.indexOf(':');
      if (sep !== -1) {
        const sid = rest.slice(0, sep);
        const rollNo = rest.slice(sep + 1);
        if (!studentsBySession.has(sid)) studentsBySession.set(sid, {});
        studentsBySession.get(sid)[rollNo] = v;
      }
    }
  }

  state.quizzes = Array.from(quizzesMap.values()).sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );

  for (const [sid, sess] of sessionsMap.entries()) {
    sess.students = studentsBySession.get(sid) || {};
    state.sessions[sid] = sess;
  }

  return state;
}

function stateToEntries(state, dirtyKeys) {
  const entries = [];
  const include = (k) => !dirtyKeys || dirtyKeys.has(k);

  if (include('meta')) {
    entries.push({
      k: 'meta',
      v: {
        version: state.version || 1,
        sessionSecret: state.sessionSecret,
        adminPin: state.adminPin,
        teacherName: state.teacherName || ''
      }
    });
  }

  for (const q of state.quizzes) {
    const k = `quiz:${q.id}`;
    if (include(k)) entries.push({ k, v: q });
  }

  for (const [sid, sess] of Object.entries(state.sessions)) {
    const sk = `session:${sid}`;
    if (include(sk)) {
      const { students, ...sessMeta } = sess;
      entries.push({ k: sk, v: sessMeta });
    }
    for (const [rollNo, st] of Object.entries(sess.students || {})) {
      const stk = `student:${sid}:${rollNo}`;
      if (include(stk)) entries.push({ k: stk, v: st });
    }
  }

  // Handle explicit deletions (tombstones)
  if (dirtyKeys) {
    const present = new Set(entries.map((e) => e.k));
    for (const k of dirtyKeys) {
      if (!present.has(k)) {
        entries.push({ k, v: { _deleted: true } });
      }
    }
  }

  return entries;
}

async function readSupabaseState() {
  const rows = await supabaseRpc('qb_get_all', { p_secret: QUIZBOX_SECRET });
  return rowsToState(rows);
}

async function writeSupabaseChanges(state, dirtyKeys) {
  const entries = stateToEntries(state, dirtyKeys);
  if (entries.length === 0) return;
  await supabaseRpc('qb_upsert_entries', {
    p_secret: QUIZBOX_SECRET,
    p_entries: entries
  });
}

// ---- Upstash Redis Fallback ----
async function readUpstashState() {
  try {
    const res = await fetch(`${UPSTASH_URL}/get/${REMOTE_KEY}`, {
      headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || !json.result) return null;
    return JSON.parse(json.result);
  } catch {
    return null;
  }
}

async function writeUpstashState(state) {
  try {
    await fetch(`${UPSTASH_URL}/set/${REMOTE_KEY}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${UPSTASH_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(state)
    });
  } catch {}
}

// ---- Local Atomic Disk Storage (Offline Classroom Mode) ----
function readLocalState() {
  try {
    if (fs.existsSync(LOCAL_DATA_FILE)) {
      const raw = fs.readFileSync(LOCAL_DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (QUIZBOX_SECRET) parsed.sessionSecret = QUIZBOX_SECRET;
      return parsed;
    }
  } catch {}
  return null;
}

function writeLocalState(state) {
  ensureDir();
  const tmpFile = `${LOCAL_DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, LOCAL_DATA_FILE);
}

async function loadState() {
  if (USE_SUPABASE) {
    const remote = await readSupabaseState();
    cachedState = remote;
    return cachedState;
  }
  if (USE_UPSTASH) {
    const remote = await readUpstashState();
    if (remote && remote.version === 1) {
      if (QUIZBOX_SECRET) remote.sessionSecret = QUIZBOX_SECRET;
      cachedState = remote;
      return cachedState;
    }
  }
  if (cachedState && !IS_VERCEL) {
    return cachedState;
  }
  const local = readLocalState();
  if (local && local.version === 1) {
    cachedState = local;
    return cachedState;
  }
  cachedState = createInitialState();
  await saveState(cachedState, ['meta']);
  return cachedState;
}

// dirtyKeys: optional array of changed keys (e.g. ['quiz:quiz_123'] or ['student:sess_1:2023-CS-01'])
// Enables conflict-free concurrent writes on Postgres when 60 students submit at once!
async function saveState(state, dirtyKeys = null) {
  cachedState = state;
  if (USE_SUPABASE) {
    await writeSupabaseChanges(state, dirtyKeys ? new Set(dirtyKeys) : null);
    return;
  }
  writeLocalState(state);
  if (USE_UPSTASH) {
    await writeUpstashState(state);
  }
}

function resetCacheForTest(customPath) {
  cachedState = null;
  if (customPath && fs.existsSync(customPath)) {
    fs.unlinkSync(customPath);
  }
}

module.exports = {
  loadState,
  saveState,
  resetCacheForTest,
  getStorageBackendName,
  IS_VERCEL,
  LOCAL_DATA_FILE
};
