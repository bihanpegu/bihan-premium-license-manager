/**
 * BIHAN PREMIUM LICENSE MANAGER — Frontend REST API Client
 * Manages API base URL configuration, secure session tokens, CSRF headers,
 * and typed HTTP requests to the Cloudflare Worker backend.
 */

const STORAGE_API_KEY = 'bihan_api_base_url';
const STORAGE_TOKEN_KEY = 'bihan_session_token';
const STORAGE_CSRF_KEY = 'bihan_csrf_token';
const STORAGE_ADMIN_KEY = 'bihan_admin_profile';

// Default API URL can be overridden via window.BIHAN_API_URL or Settings page
const DEFAULT_API_URL =
  (typeof window !== 'undefined' && window.BIHAN_API_URL) || '';

export function getApiBaseUrl() {
  const saved = localStorage.getItem(STORAGE_API_KEY);
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_URL.replace(/\/+$/, '');
}

export function setApiBaseUrl(url) {
  const clean = (url || '').trim().replace(/\/+$/, '');
  if (clean) {
    localStorage.setItem(STORAGE_API_KEY, clean);
  } else {
    localStorage.removeItem(STORAGE_API_KEY);
  }
}

export function getSessionToken() {
  return sessionStorage.getItem(STORAGE_TOKEN_KEY) || localStorage.getItem(STORAGE_TOKEN_KEY) || '';
}

export function getCsrfToken() {
  return sessionStorage.getItem(STORAGE_CSRF_KEY) || localStorage.getItem(STORAGE_CSRF_KEY) || '';
}

export function getStoredAdmin() {
  try {
    const raw = sessionStorage.getItem(STORAGE_ADMIN_KEY) || localStorage.getItem(STORAGE_ADMIN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession({ token, csrf_token, admin }, remember = true) {
  const store = remember ? localStorage : sessionStorage;
  if (token) store.setItem(STORAGE_TOKEN_KEY, token);
  if (csrf_token) store.setItem(STORAGE_CSRF_KEY, csrf_token);
  if (admin) store.setItem(STORAGE_ADMIN_KEY, JSON.stringify(admin));
}

export function clearAuthSession() {
  for (const store of [localStorage, sessionStorage]) {
    store.removeItem(STORAGE_TOKEN_KEY);
    store.removeItem(STORAGE_CSRF_KEY);
    store.removeItem(STORAGE_ADMIN_KEY);
  }
}

export async function apiRequest(endpoint, { method = 'GET', body = null, auth = true } = {}) {
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}${endpoint}`;
  const headers = {
    Accept: 'application/json',
  };

  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = getSessionToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const csrf = getCsrfToken();
    if (csrf && method !== 'GET') {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: body !== null ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    throw new Error(
      `Cannot connect to API server (${baseUrl || 'same-origin'}). Verify the Cloudflare Worker URL in Settings.`
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Unexpected server response (HTTP ${response.status}).`);
  }

  if (response.status === 401 && auth && !endpoint.startsWith('/api/auth/login')) {
    clearAuthSession();
    if (!window.location.pathname.endsWith('login.html')) {
      window.location.href = 'login.html?expired=1';
    }
    throw new Error(data.error || 'Session expired. Please log in again.');
  }

  if (!response.ok || data.success === false) {
    const err = new Error(data.error || `Request failed (HTTP ${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export const API = {
  health: () => apiRequest('/api/health', { auth: false }),
  setupStatus: () => apiRequest('/api/auth/setup-status', { auth: false }),
  setupFirstAdmin: (payload) =>
    apiRequest('/api/auth/setup', { method: 'POST', body: payload, auth: false }),
  login: (payload) =>
    apiRequest('/api/auth/login', { method: 'POST', body: payload, auth: false }),
  logout: () => apiRequest('/api/auth/logout', { method: 'POST' }),
  me: () => apiRequest('/api/auth/me'),
  changePassword: (payload) =>
    apiRequest('/api/auth/change-password', { method: 'POST', body: payload }),

  dashboardStats: () => apiRequest('/api/dashboard/stats'),
  listLicenses: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest(`/api/license/list${suffix}`);
  },
  licenseDetails: (id) => apiRequest(`/api/license/details?id=${encodeURIComponent(id)}`),
  generateLicenses: (payload) =>
    apiRequest('/api/license/generate', { method: 'POST', body: payload }),
  updateLicense: (payload) =>
    apiRequest('/api/license/update', { method: 'POST', body: payload }),
  revokeLicense: (payload) =>
    apiRequest('/api/license/revoke', { method: 'POST', body: payload }),
  resetActivations: (payload) =>
    apiRequest('/api/license/reset-activations', { method: 'POST', body: payload }),
  deleteLicense: (payload) =>
    apiRequest('/api/license/delete', { method: 'POST', body: payload }),
  bulkDeleteLicenses: (payload) =>
    apiRequest('/api/license/bulk-delete', { method: 'POST', body: payload }),
  listDeletedLicenses: (search = '') => {
    const suffix = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiRequest(`/api/admin/deleted-licenses${suffix}`);
  },
  listAuditLogs: (limit = 50) => apiRequest(`/api/admin/audit-logs?limit=${limit}`),

  // Public verification & activation endpoints (also used by Settings API Tester)
  activateLicense: (payload) =>
    apiRequest('/api/license/activate', { method: 'POST', body: payload, auth: false }),
  verifyLicense: (payload) =>
    apiRequest('/api/license/verify', { method: 'POST', body: payload, auth: false }),
  deactivateDevice: (payload) =>
    apiRequest('/api/license/deactivate', { method: 'POST', body: payload, auth: false }),
};
