/**
 * BIHAN PREMIUM LICENSE MANAGER — Cloudflare Worker Entry Point
 * REST API Router, CORS, Security Headers, and Rate Limiting.
 */

import {
  checkRateLimit,
  getClientIp,
  handleChangePassword,
  handleFirstAdminSetup,
  handleLogin,
  handleLogout,
  handleSetupStatus,
  requireAdmin,
} from './auth.js';
import {
  handleActivateLicense,
  handleBulkDeleteLicenses,
  handleDeactivateDevice,
  handleDeleteLicense,
  handleGenerateLicenses,
  handleLicenseDetails,
  handleListLicenses,
  handleResetActivations,
  handleRevokeLicense,
  handleUpdateLicense,
  handleVerifyLicense,
} from './license.js';
import {
  handleDashboardStats,
  handleListAuditLogs,
  handleListDeletedLicenses,
} from './admin.js';

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowedRaw = env.ALLOWED_ORIGINS || '*';
  let allowOrigin = '*';

  if (allowedRaw === '*') {
    allowOrigin = origin || '*';
  } else {
    const allowedList = allowedRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (origin && allowedList.includes(origin)) {
      allowOrigin = origin;
    } else if (allowedList.length > 0) {
      allowOrigin = allowedList[0];
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CSRF-Token',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cache-Control': 'no-store',
  };
}

function jsonResponse(request, env, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(request, env),
      ...securityHeaders(),
      ...extraHeaders,
    },
  });
}

async function parseJsonBody(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.includes('application/json')) {
    return { ok: false, error: 'Content-Type must be application/json.' };
  }
  try {
    const text = await request.text();
    if (!text) return { ok: true, data: {} };
    if (text.length > 512 * 1024) {
      return { ok: false, error: 'Request payload too large.' };
    }
    const data = JSON.parse(text);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return { ok: false, error: 'JSON body must be an object.' };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Malformed JSON body.' };
  }
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = request.method.toUpperCase();

      if (method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            ...getCorsHeaders(request, env),
            ...securityHeaders(),
          },
        });
      }

      // Health check
      if (path === '/api/health' && method === 'GET') {
        return jsonResponse(request, env, 200, {
          success: true,
          service: 'BIHAN PREMIUM LICENSE MANAGER API',
          status: 'healthy',
          timestamp: new Date().toISOString(),
        });
      }

      if (!env.DB) {
        return jsonResponse(request, env, 500, {
          success: false,
          error: 'Database binding (DB) is not configured.',
        });
      }

      // Global & route-specific rate limiting
      const ip = getClientIp(request);
      const isAuthRoute = path.startsWith('/api/auth/login') || path.startsWith('/api/auth/setup');
      const isPublicLicenseRoute =
        path === '/api/license/activate' ||
        path === '/api/license/verify' ||
        path === '/api/license/deactivate';

      if (isAuthRoute) {
        const rl = await checkRateLimit(env.DB, `auth:${ip}`, 20, 300);
        if (!rl.allowed) {
          return jsonResponse(request, env, 429, {
            success: false,
            error: `Too many authentication requests. Retry in ${rl.resetIn}s.`,
          });
        }
      } else if (isPublicLicenseRoute) {
        const rl = await checkRateLimit(env.DB, `pub:${ip}`, 60, 60);
        if (!rl.allowed) {
          return jsonResponse(request, env, 429, {
            success: false,
            error: `Rate limit exceeded. Retry in ${rl.resetIn}s.`,
          });
        }
      }

      // ------------------------------------------------------------------
      // AUTHENTICATION ROUTES
      // ------------------------------------------------------------------
      if (path === '/api/auth/setup-status' && method === 'GET') {
        const res = await handleSetupStatus(env);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/auth/setup' && method === 'POST') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleFirstAdminSetup(request, env, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/auth/login' && method === 'POST') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleLogin(request, env, parsed.data);
        return jsonResponse(request, env, res.status, res.body, res.headers);
      }

      if (path === '/api/auth/logout' && method === 'POST') {
        const res = await handleLogout(request, env);
        return jsonResponse(request, env, res.status, res.body, res.headers);
      }

      if (path === '/api/auth/me' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        return jsonResponse(request, env, 200, {
          success: true,
          admin: {
            id: auth.admin.id,
            username: auth.admin.username,
            email: auth.admin.email,
            role: auth.admin.role,
          },
          csrf_token: auth.admin.csrfToken,
        });
      }

      if (path === '/api/auth/change-password' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleChangePassword(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      // ------------------------------------------------------------------
      // PUBLIC LICENSE VERIFICATION & ACTIVATION API
      // ------------------------------------------------------------------
      if (path === '/api/license/activate' && method === 'POST') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleActivateLicense(request, env, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/verify' && method === 'POST') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleVerifyLicense(request, env, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/deactivate' && method === 'POST') {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleDeactivateDevice(request, env, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      // ------------------------------------------------------------------
      // PROTECTED ADMIN LICENSE & DASHBOARD API
      // ------------------------------------------------------------------
      if (path === '/api/dashboard/stats' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const res = await handleDashboardStats(env);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/list' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const res = await handleListLicenses(env, url);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/details' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const res = await handleLicenseDetails(env, url);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/generate' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleGenerateLicenses(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/update' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleUpdateLicense(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/revoke' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleRevokeLicense(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/reset-activations' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleResetActivations(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/delete' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleDeleteLicense(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/license/bulk-delete' && method === 'POST') {
        const auth = await requireAdmin(request, env, { checkCsrf: true });
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return jsonResponse(request, env, 400, { success: false, error: parsed.error });
        const res = await handleBulkDeleteLicenses(request, env, auth.admin, parsed.data);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/admin/deleted-licenses' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const res = await handleListDeletedLicenses(env, url);
        return jsonResponse(request, env, res.status, res.body);
      }

      if (path === '/api/admin/audit-logs' && method === 'GET') {
        const auth = await requireAdmin(request, env);
        if (!auth.ok) return jsonResponse(request, env, auth.status, { success: false, error: auth.error });
        const res = await handleListAuditLogs(env, url);
        return jsonResponse(request, env, res.status, res.body);
      }

      return jsonResponse(request, env, 404, {
        success: false,
        error: `Endpoint not found: ${method} ${path}`,
      });
    } catch (err) {
      console.error('Worker unhandled error:', err);
      return jsonResponse(request, env, 500, {
        success: false,
        error: 'Internal server error.',
      });
    }
  },
};
