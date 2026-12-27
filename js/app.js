/**
 * BIHAN PREMIUM LICENSE MANAGER — Shared UI Utilities, Navigation & Shell
 */

import { API, clearAuthSession, getStoredAdmin, saveAuthSession } from './api.js';

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDate(isoStr, includeTime = false) {
  if (!isoStr) return 'Lifetime';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const opts = includeTime
    ? { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: '2-digit' };
  return d.toLocaleDateString(undefined, opts);
}

export function statusBadge(status) {
  const s = String(status || 'UNUSED').toUpperCase();
  const cls =
    s === 'ACTIVE'
      ? 'badge-active'
      : s === 'UNUSED'
      ? 'badge-unused'
      : s === 'EXPIRED'
      ? 'badge-expired'
      : s === 'REVOKED'
      ? 'badge-revoked'
      : 'badge-deleted';
  return `<span class="badge ${cls}">${escapeHtml(s)}</span>`;
}

export function showToast(message, type = 'info', duration = 3800) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'all 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, duration);
}

export async function copyToClipboard(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label, 'success');
  }
}

export function exportRowsToCsv(filename, headers, rows) {
  const escapeCell = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Verifies administrator session and wires up sidebar navigation,
 * mobile drawer toggle, admin profile badge, and logout button.
 */
export async function initProtectedPage() {
  initMobileSidebar();
  wireLogoutButtons();

  // Populate cached profile immediately to prevent layout shift
  const cached = getStoredAdmin();
  if (cached) renderAdminProfile(cached);

  try {
    const res = await API.me();
    saveAuthSession({ admin: res.admin, csrf_token: res.csrf_token }, true);
    renderAdminProfile(res.admin);
    return res.admin;
  } catch (err) {
    clearAuthSession();
    window.location.href = 'login.html';
    return null;
  }
}

function renderAdminProfile(admin) {
  const nameEl = document.getElementById('admin-username');
  const roleEl = document.getElementById('admin-role');
  const avatarEl = document.getElementById('admin-avatar');
  if (nameEl) nameEl.textContent = admin.username || 'Admin';
  if (roleEl) roleEl.textContent = admin.role || 'SUPER_ADMIN';
  if (avatarEl) avatarEl.textContent = (admin.username || 'A').slice(0, 2).toUpperCase();
}

function initMobileSidebar() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!menuBtn || !sidebar || !backdrop) return;

  const closeMenu = () => {
    sidebar.classList.remove('open');
    backdrop.classList.remove('open');
  };

  menuBtn.addEventListener('click', () => {
    sidebar.classList.toggle('open');
    backdrop.classList.toggle('open');
  });
  backdrop.addEventListener('click', closeMenu);
}

function wireLogoutButtons() {
  document.querySelectorAll('[data-logout-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await API.logout();
      } catch {
        // Always clear client session even if network call fails
      } finally {
        clearAuthSession();
        window.location.href = 'login.html?logged_out=1';
      }
    });
  });
}
