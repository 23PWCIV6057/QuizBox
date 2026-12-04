'use strict';

const crypto = require('crypto');

const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEYLEN = 32;
const PBKDF2_DIGEST = 'sha256';
const ADMIN_COOKIE_NAME = 'qb_admin';
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// In-memory brute-force protection for admin PIN attempts (per IP)
const loginAttempts = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 2 * 60 * 1000; // 2 minutes

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .pbkdf2Sync(String(pin), salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST)
    .toString('hex');
  return { salt, hash };
}

function verifyPin(pin, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const derived = crypto.pbkdf2Sync(
    String(pin),
    stored.salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST
  );
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry) return { allowed: true };
  if (now > entry.resetAt) {
    loginAttempts.delete(ip);
    return { allowed: true };
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000)
    };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginAttempts(ip) {
  loginAttempts.delete(ip);
}

function signAdminSession(secret) {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + ADMIN_SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex')
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminSession(token, secret) {
  if (!token || typeof token !== 'string' || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.role === 'admin' && typeof data.exp === 'number' && data.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function buildAdminCookie(token, isHttps) {
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function clearAdminCookie() {
  return `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

function generateToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function generateId(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

function generateJoinCode() {
  // Easy-to-read uppercase letters & digits (excluding confusing O/0, I/1, L)
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

function sanitizeText(str, maxLen = 500) {
  if (typeof str !== 'string') return '';
  return str.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function normalizeRollNo(str) {
  return sanitizeText(str, 40).toUpperCase().replace(/\s+/g, '');
}

// Neutralize CSV formula injection (Excel =, +, -, @, \t, \r)
function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  if (/[",\n\r]/.test(str)) {
    str = '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

// Escape Wi-Fi QR special characters per ZXing spec: \ ; , " :
function escapeWifiField(str) {
  return String(str || '').replace(/([\\;,":])/g, '\\$1');
}

module.exports = {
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
  generateToken,
  generateId,
  generateJoinCode,
  sanitizeText,
  normalizeRollNo,
  escapeCsvCell,
  escapeWifiField
};
