/**
 * BIHAN PREMIUM LICENSE MANAGER — Admin Dashboard Controller
 */

import { API } from './api.js';
import { escapeHtml, formatDate, initProtectedPage, showToast } from './app.js';

document.addEventListener('DOMContentLoaded', async () => {
  const admin = await initProtectedPage();
  if (!admin) return;

  const refreshBtn = document.getElementById('refresh-dashboard-btn');
  const quickSearchForm = document.getElementById('quick-search-form');
  const quickSearchInput = document.getElementById('quick-search-input');
  const quickStatusFilter = document.getElementById('quick-status-filter');

  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => loadDashboard(true));
  }

  if (quickSearchForm) {
    quickSearchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const params = new URLSearchParams();
      if (quickSearchInput.value.trim()) params.set('search', quickSearchInput.value.trim());
      if (quickStatusFilter.value) params.set('status', quickStatusFilter.value);
      window.location.href = `licenses.html${params.toString() ? `?${params.toString()}` : ''}`;
    });
  }

  await loadDashboard(false);
});

async function loadDashboard(notify = false) {
  try {
    const data = await API.dashboardStats();
    const s = data.stats;

    setText('stat-total', s.total_licenses);
    setText('stat-active', s.active_licenses);
    setText('stat-unused', s.unused_licenses);
    setText('stat-expired', s.expired_licenses);
    setText('stat-revoked', s.revoked_licenses);
    setText('stat-deleted', s.deleted_licenses);
    setText('stat-activations', s.total_device_activations);

    renderDistributionBars(s);
    renderRecentActivity(data.recent_activity || []);
    renderRecentActivations(data.recent_activations || []);

    if (notify) showToast('Dashboard statistics refreshed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = Number(value || 0).toLocaleString();
}

function renderDistributionBars(s) {
  const container = document.getElementById('status-distribution');
  if (!container) return;

  const total = Math.max(1, s.total_licenses);
  const rows = [
    { label: 'Active Licenses', count: s.active_licenses, color: '#22c55e' },
    { label: 'Unused Licenses', count: s.unused_licenses, color: '#38bdf8' },
    { label: 'Expired Licenses', count: s.expired_licenses, color: '#f59e0b' },
    { label: 'Revoked Licenses', count: s.revoked_licenses, color: '#ef4444' },
  ];

  container.innerHTML = rows
    .map((r) => {
      const pct = s.total_licenses === 0 ? 0 : Math.round((r.count / total) * 100);
      return `
        <div class="stat-bar-row">
          <div class="stat-bar-head">
            <span>${escapeHtml(r.label)}</span>
            <strong>${r.count} (${pct}%)</strong>
          </div>
          <div class="stat-bar-track">
            <div class="stat-bar-fill" style="width:${pct}%; background:${r.color};"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderRecentActivity(items) {
  const container = document.getElementById('recent-activity-list');
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = '<div class="empty-state">No administrative activity recorded yet.</div>';
    return;
  }

  container.innerHTML = items
    .map(
      (item) => `
      <div class="activity-item">
        <div>
          <div class="activity-action">${escapeHtml(item.action)} <span style="color:var(--text-muted); font-weight:400;">by ${escapeHtml(item.admin_username)}</span></div>
          <div class="activity-details">${escapeHtml(item.target_id ? `[${item.target_id}] ` : '')}${escapeHtml(item.details)}</div>
        </div>
        <div class="activity-time">${escapeHtml(formatDate(item.created_at, true))}</div>
      </div>
    `
    )
    .join('');
}

function renderRecentActivations(items) {
  const container = document.getElementById('recent-activations-list');
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = '<div class="empty-state">No device activations logged yet.</div>';
    return;
  }

  container.innerHTML = items
    .map(
      (item) => `
      <div class="activity-item">
        <div>
          <div class="activity-action">${escapeHtml(item.event_type)} &mdash; ${escapeHtml(item.license_key)}</div>
          <div class="activity-details">Device: <code style="color:var(--text-primary);">${escapeHtml(item.device_id)}</code> &middot; ${escapeHtml(item.details)}</div>
        </div>
        <div class="activity-time">${escapeHtml(formatDate(item.created_at, true))}</div>
      </div>
    `
    )
    .join('');
}
