/**
 * BIHAN PREMIUM LICENSE MANAGER — Authentication & Security Module
 * Implements Web Crypto PBKDF2-SHA256 hashing, secure server-side sessions,
 * CSRF protection, brute-force lockout, and first-admin initialization.
 */

const PBKDF2_ITERATIONS = 100000;
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
export const SESSION_COOKIE_NAME = 'bihan_session';

export function nowIso() {
  return new Date().toISOString();
}

export function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '127.0.0.1'
  );
}

export function sanitizeString(value, maxLen = 255) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function randomHex(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;
  const salt = hexToBytes(parts[2]);
  const expectedHex = parts[3];

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(derived));
  return timingSafeEqual(actualHex, expectedHex);
}

export function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

export function buildSessionCookie(token, maxAgeSeconds, isSecure = true) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

export async function logAudit(db, { adminId = null, adminUsername = 'SYSTEM', action, targetType, targetId = '', details = '', ipAddress = '' }) {
  await db
    .prepare(
      `INSERT INTO audit_logs (admin_id, admin_username, action, target_type, target_id, details, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      adminId,
      sanitizeString(adminUsername, 100) || 'SYSTEM',
      sanitizeString(action, 80),
      sanitizeString(targetType, 60),
      sanitizeString(String(targetId), 120),
      sanitizeString(details, 1000),
      sanitizeString(ipAddress, 64),
      nowIso()
    )
    .run();
}

export async function checkRateLimit(db, rateKey, maxRequests, windowSeconds) {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT request_count, window_start FROM rate_limits WHERE rate_key = ?')
    .bind(rateKey)
    .first();

  if (!row || nowSec - row.window_start >= windowSeconds) {
    await db
      .prepare(
        `INSERT INTO rate_limits (rate_key, request_count, window_start, updated_at)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(rate_key) DO UPDATE SET request_count = 1, window_start = excluded.window_start, updated_at = excluded.updated_at`
      )
      .bind(rateKey, nowSec, nowIso())
      .run();
    return { allowed: true, remaining: maxRequests - 1, resetIn: windowSeconds };
  }

  if (row.request_count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetIn: Math.max(1, windowSeconds - (nowSec - row.window_start)),
    };
  }

  await db
    .prepare('UPDATE rate_limits SET request_count = request_count + 1, updated_at = ? WHERE rate_key = ?')
    .bind(nowIso(), rateKey)
    .run();

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - (row.request_count + 1)),
    resetIn: Math.max(1, windowSeconds - (nowSec - row.window_start)),
  };
}

export function extractSessionToken(request) {
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], source: 'cookie' };
  }
  return { token: null, source: null };
}

export async function requireAdmin(request, env, { checkCsrf = false } = {}) {
  const { token, source } = extractSessionToken(request);
  if (!token) {
    return { ok: false, status: 401, error: 'Authentication required. Please log in.' };
  }

  const tokenHash = await sha256Hex(token);
  const now = nowIso();

  const session = await env.DB.prepare(
    `SELECT s.id AS session_id, s.admin_id, s.csrf_token, s.expires_at,
            a.username, a.email, a.role, a.is_active
     FROM admin_sessions s
     INNER JOIN administrators a ON a.id = s.admin_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!session) {
    return { ok: false, status: 401, error: 'Invalid or expired session. Please log in again.' };
  }

  if (session.expires_at <= now) {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?').bind(session.session_id).run();
    return { ok: false, status: 401, error: 'Session has expired. Please log in again.' };
  }

  if (!session.is_active) {
    return { ok: false, status: 403, error: 'Administrator account is disabled.' };
  }

  // Enforce CSRF token validation on state-changing requests authenticated via cookies
  if (checkCsrf && source === 'cookie') {
    const headerCsrf = request.headers.get('X-CSRF-Token') || '';
    if (!headerCsrf || !timingSafeEqual(headerCsrf, session.csrf_token)) {
      return { ok: false, status: 403, error: 'Invalid or missing CSRF token.' };
    }
  }

  return {
    ok: true,
    admin: {
      id: session.admin_id,
      username: session.username,
      email: session.email,
      role: session.role,
      sessionId: session.session_id,
      csrfToken: session.csrf_token,
    },
  };
}

export async function handleSetupStatus(env) {
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM administrators').first();
  const needsSetup = (countRow?.cnt || 0) === 0;
  return {
    status: 200,
    body: {
      success: true,
      needs_setup: needsSetup,
    },
  };
}

export async function handleFirstAdminSetup(request, env, body) {
  const ip = getClientIp(request);
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM administrators').first();
  if ((countRow?.cnt || 0) > 0) {
    return {
      status: 403,
      body: { success: false, error: 'Initial administrator setup has already been completed.' },
    };
  }

  const expectedSecret = env.SETUP_SECRET;
  if (!expectedSecret || expectedSecret.length < 8) {
    return {
      status: 500,
      body: {
        success: false,
        error: 'Server SETUP_SECRET is not configured. Set SETUP_SECRET via Wrangler secrets before initializing.',
      },
    };
  }

  const providedSecret = typeof body.setup_secret === 'string' ? body.setup_secret.trim() : '';
  if (!timingSafeEqual(providedSecret, expectedSecret)) {
    await logAudit(env.DB, {
      action: 'SETUP_FAILED',
      targetType: 'ADMINISTRATOR',
      details: 'Invalid setup secret supplied during first-admin setup',
      ipAddress: ip,
    });
    return { status: 403, body: { success: false, error: 'Invalid setup secret.' } };
  }

  const username = sanitizeString(body.username, 50);
  const email = sanitizeString(body.email, 120).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';

  if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
    return {
      status: 400,
      body: { success: false, error: 'Username must be 3-50 characters (letters, numbers, _, ., -).' },
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 400, body: { success: false, error: 'Please provide a valid email address.' } };
  }
  if (password.length < 10) {
    return { status: 400, body: { success: false, error: 'Password must be at least 10 characters long.' } };
  }

  const passwordHash = await hashPassword(password);
  const now = nowIso();

  const insertRes = await env.DB.prepare(
    `INSERT INTO administrators (username, email, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'SUPER_ADMIN', 1, ?, ?)`
  )
    .bind(username, email, passwordHash, now, now)
    .run();

  const adminId = insertRes.meta?.last_row_id || null;

  await logAudit(env.DB, {
    adminId,
    adminUsername: username,
    action: 'FIRST_ADMIN_CREATED',
    targetType: 'ADMINISTRATOR',
    targetId: String(adminId || ''),
    details: `Initial SUPER_ADMIN account created (${email})`,
    ipAddress: ip,
  });

  return {
    status: 201,
    body: {
      success: true,
      message: 'Administrator account created successfully. You can now log in.',
      admin: { id: adminId, username, email, role: 'SUPER_ADMIN' },
    },
  };
}

export async function handleLogin(request, env, body) {
  const ip = getClientIp(request);
  const identifier = sanitizeString(body.username || body.identifier || '', 120);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!identifier || !password) {
    return { status: 400, body: { success: false, error: 'Username/email and password are required.' } };
  }

  const admin = await env.DB.prepare(
    `SELECT id, username, email, password_hash, role, is_active, failed_login_attempts, locked_until
     FROM administrators
     WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)`
  )
    .bind(identifier, identifier)
    .first();

  if (!admin) {
    return { status: 401, body: { success: false, error: 'Invalid credentials.' } };
  }

  if (!admin.is_active) {
    return { status: 403, body: { success: false, error: 'This administrator account is disabled.' } };
  }

  const now = new Date();
  const nowStr = now.toISOString();

  if (admin.locked_until && admin.locked_until > nowStr) {
    const remainingMin = Math.ceil((new Date(admin.locked_until).getTime() - now.getTime()) / 60000);
    return {
      status: 429,
      body: {
        success: false,
        error: `Account temporarily locked due to repeated failed attempts. Try again in ${remainingMin} minute(s).`,
      },
    };
  }

  const valid = await verifyPassword(password, admin.password_hash);
  if (!valid) {
    const newAttempts = (admin.failed_login_attempts || 0) + 1;
    const lockedUntil =
      newAttempts >= MAX_FAILED_ATTEMPTS
        ? new Date(now.getTime() + LOCKOUT_DURATION_MS).toISOString()
        : null;

    await env.DB.prepare(
      `UPDATE administrators
       SET failed_login_attempts = ?, locked_until = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(newAttempts, lockedUntil, nowStr, admin.id)
      .run();

    await logAudit(env.DB, {
      adminId: admin.id,
      adminUsername: admin.username,
      action: lockedUntil ? 'LOGIN_LOCKED' : 'LOGIN_FAILED',
      targetType: 'ADMINISTRATOR',
      targetId: String(admin.id),
      details: `Failed login attempt #${newAttempts}`,
      ipAddress: ip,
    });

    return {
      status: 401,
      body: {
        success: false,
        error: lockedUntil
          ? 'Too many failed attempts. Account locked for 15 minutes.'
          : 'Invalid credentials.',
      },
    };
  }

  // Successful login — reset failed attempts and create session
  const sessionToken = randomHex(32);
  const tokenHash = await sha256Hex(sessionToken);
  const csrfToken = randomHex(24);
  const sessionId = crypto.randomUUID ? crypto.randomUUID() : randomHex(16);
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString();
  const userAgent = sanitizeString(request.headers.get('User-Agent') || '', 250);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE administrators
       SET failed_login_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ?
       WHERE id = ?`
    ).bind(nowStr, nowStr, admin.id),
    env.DB.prepare(
      `INSERT INTO admin_sessions (id, admin_id, token_hash, csrf_token, ip_address, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(sessionId, admin.id, tokenHash, csrfToken, ip, userAgent, expiresAt, nowStr),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(nowStr),
  ]);

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: 'LOGIN_SUCCESS',
    targetType: 'SESSION',
    targetId: sessionId,
    details: 'Administrator logged in',
    ipAddress: ip,
  });

  const isHttps = request.url.startsWith('https://');
  const cookie = buildSessionCookie(sessionToken, Math.floor(SESSION_DURATION_MS / 1000), isHttps);

  return {
    status: 200,
    headers: { 'Set-Cookie': cookie },
    body: {
      success: true,
      token: sessionToken,
      csrf_token: csrfToken,
      expires_at: expiresAt,
      admin: {
        id: admin.id,
        username: admin.username,
        email: admin.email,
        role: admin.role,
      },
    },
  };
}

export async function handleLogout(request, env) {
  const ip = getClientIp(request);
  const auth = await requireAdmin(request, env, { checkCsrf: false });
  if (auth.ok) {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?')
      .bind(auth.admin.sessionId)
      .run();
    await logAudit(env.DB, {
      adminId: auth.admin.id,
      adminUsername: auth.admin.username,
      action: 'LOGOUT',
      targetType: 'SESSION',
      targetId: auth.admin.sessionId,
      details: 'Administrator logged out',
      ipAddress: ip,
    });
  }

  const isHttps = request.url.startsWith('https://');
  const clearCookie = buildSessionCookie('', 0, isHttps);

  return {
    status: 200,
    headers: { 'Set-Cookie': clearCookie },
    body: { success: true, message: 'Logged out successfully.' },
  };
}

export async function handleChangePassword(request, env, admin, body) {
  const ip = getClientIp(request);
  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

  if (!currentPassword || !newPassword) {
    return { status: 400, body: { success: false, error: 'Current password and new password are required.' } };
  }
  if (newPassword.length < 10) {
    return { status: 400, body: { success: false, error: 'New password must be at least 10 characters long.' } };
  }

  const row = await env.DB.prepare('SELECT password_hash FROM administrators WHERE id = ?')
    .bind(admin.id)
    .first();

  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    return { status: 401, body: { success: false, error: 'Current password is incorrect.' } };
  }

  const newHash = await hashPassword(newPassword);
  const now = nowIso();

  await env.DB.batch([
    env.DB.prepare('UPDATE administrators SET password_hash = ?, updated_at = ? WHERE id = ?').bind(
      newHash,
      now,
      admin.id
    ),
    env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND id != ?').bind(
      admin.id,
      admin.sessionId
    ),
  ]);

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: 'PASSWORD_CHANGED',
    targetType: 'ADMINISTRATOR',
    targetId: String(admin.id),
    details: 'Administrator updated password and revoked other sessions',
    ipAddress: ip,
  });

  return { status: 200, body: { success: true, message: 'Password updated successfully.' } };
}
