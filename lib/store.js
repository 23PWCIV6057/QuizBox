'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IS_VERCEL = Boolean(process.env.VERCEL);
const LOCAL_DATA_DIR = IS_VERCEL ? '/tmp/quizbox-data' : path.join(__dirname, '..', 'data');
const LOCAL_DATA_FILE = path.join(LOCAL_DATA_DIR, 'quizbox.json');

const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const REMOTE_KEY = 'quizbox:state:v1';

function createInitialState() {
  return {
    version: 1,
    sessionSecret: process.env.QUIZBOX_SECRET || crypto.randomBytes(32).toString('hex'),
    adminPin: null, // { salt, hash } — never hardcoded!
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

async function readRemoteState() {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return null;
  try {
    const res = await fetch(`${UPSTASH_URL.replace(/\/$/, '')}/get/${REMOTE_KEY}`, {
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

async function writeRemoteState(state) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return;
  try {
    await fetch(`${UPSTASH_URL.replace(/\/$/, '')}/set/${REMOTE_KEY}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${UPSTASH_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(state)
    });
  } catch {
    // Non-fatal fallback to local temp file
  }
}

function readLocalState() {
  try {
    if (fs.existsSync(LOCAL_DATA_FILE)) {
      const raw = fs.readFileSync(LOCAL_DATA_FILE, 'utf8');
      return JSON.parse(raw);
    }
  } catch {
    // Corrupted file fallback
  }
  return null;
}

function writeLocalState(state) {
  ensureDir();
  const tmpFile = `${LOCAL_DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, LOCAL_DATA_FILE);
}

async function loadState() {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    const remote = await readRemoteState();
    if (remote && remote.version === 1) {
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
  await saveState(cachedState);
  return cachedState;
}

async function saveState(state) {
  cachedState = state;
  writeLocalState(state);
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    await writeRemoteState(state);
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
  IS_VERCEL,
  LOCAL_DATA_FILE
};
