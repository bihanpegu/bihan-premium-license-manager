/**
 * BIHAN PREMIUM LICENSE MANAGER — License Management & Deletion History Controller
 * Supports Search, Status Filtering, View Details, Edit, Extend Expiration,
 * Revoke, Reset Device Activations, Individual Delete, Select All & Bulk Delete,
 * and Historical Deleted Licenses Audit Table.
 */

import { API } from './api.js';
import {
  copyToClipboard,
  escapeHtml,
  exportRowsToCsv,
  formatDate,
  initProtectedPage,
  showToast,
  statusBadge,
} from './app.js';

let currentLicenses = [];
let selectedIds = new Set();
let pendingDeleteTargets = []; // Array of { id, license_key }
let currentTab = 'operational';

document.addEventListener('DOMContentLoaded', async () => {
  const admin = await initProtectedPage();
  if (!admin) return;

  // Read initial query params from Dashboard quick search
  const params = new URLSearchParams(window.location.search);
  const searchInput = document.getElementById('license-search');
  const statusSelect = document.getElementById('license-status-filter');
  if (params.get('search')) searchInput.value = params.get('search');
  if (params.get('status')) statusSelect.value = params.get('status');

  // Tab switching
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentTab = btn.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-operational').style.display =
        currentTab === 'operational' ? 'block' : 'none';
      document.getElementById('tab-deleted').style.display =
        currentTab === 'deleted' ? 'block' : 'none';
      if (currentTab === 'deleted') {
        loadDeletedHistory();
      } else {
        loadLicenses();
      }
    });
  });

  // Search & Filter listeners
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadLicenses(), 260);
  });
  statusSelect.addEventListener('change', () => loadLicenses());

  document.getElementById('refresh-licenses-btn').addEventListener('click', () => loadLicenses(true));
  document.getElementById('export-licenses-csv-btn').addEventListener('click', exportCurrentTableCsv);

  // Deleted history search
  const delSearch = document.getElementById('deleted-search');
  let delTimer = null;
  delSearch.addEventListener('input', () => {
    clearTimeout(delTimer);
    delTimer = setTimeout(() => loadDeletedHistory(), 260);
  });
  document.getElementById('refresh-deleted-btn').addEventListener('click', () => loadDeletedHistory(true));

  // Select All checkbox
  const selectAllCb = document.getElementById('select-all-checkbox');
  selectAllCb.addEventListener('change', () => {
    selectedIds.clear();
    if (selectAllCb.checked) {
      currentLicenses.forEach((l) => selectedIds.add(l.id));
    }
    syncSelectionUI();
  });

  // Bulk Delete button
  document.getElementById('bulk-delete-btn').addEventListener('click', () => {
    const targets = currentLicenses
      .filter((l) => selectedIds.has(l.id))
      .map((l) => ({ id: l.id, license_key: l.license_key }));
    if (targets.length === 0) return;
    openDeleteConfirmModal(targets);
  });

  document.getElementById('clear-selection-btn').addEventListener('click', () => {
    selectedIds.clear();
    syncSelectionUI();
  });

  // Modal close handlers
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const overlay = btn.closest('.modal-overlay');
      if (overlay) overlay.classList.remove('open');
    });
  });

  // Edit License Form submit
  document.getElementById('edit-license-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = parseInt(document.getElementById('edit-id').value, 10);
    const expVal = document.getElementById('edit-expires-at').value;
    try {
      await API.updateLicense({
        id,
        product_name: document.getElementById('edit-product').value.trim(),
        customer_name: document.getElementById('edit-customer').value.trim(),
        description: document.getElementById('edit-description').value.trim(),
        max_devices: parseInt(document.getElementById('edit-max-devices').value, 10),
        expires_at: expVal ? new Date(`${expVal}T23:59:59.000Z`).toISOString() : null,
      });
      closeModal('modal-edit');
      showToast('License updated successfully.', 'success');
      await loadLicenses();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Extend Expiration Form submit
  document.getElementById('extend-license-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = parseInt(document.getElementById('extend-id').value, 10);
    const days = parseInt(document.getElementById('extend-days').value, 10);
    try {
      await API.updateLicense({ id, extend_days: days });
      closeModal('modal-extend');
      showToast(`License extended by ${days} day(s).`, 'success');
      await loadLicenses();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Confirm Delete (Single or Bulk)
  document.getElementById('confirm-delete-btn').addEventListener('click', async () => {
    if (pendingDeleteTargets.length === 0) return;
    const btn = document.getElementById('confirm-delete-btn');
    const reason = document.getElementById('delete-reason-input').value.trim() || 'Deleted by administrator';
    btn.disabled = true;
    btn.textContent = 'Deleting...';

    try {
      if (pendingDeleteTargets.length === 1) {
        const res = await API.deleteLicense({
          id: pendingDeleteTargets[0].id,
          reason,
        });
        showToast(res.message, 'success');
      } else {
        const res = await API.bulkDeleteLicenses({
          ids: pendingDeleteTargets.map((t) => t.id),
          reason,
        });
        showToast(res.message, 'success');
      }
      selectedIds.clear();
      pendingDeleteTargets = [];
      closeModal('modal-delete');
      await Promise.all([loadLicenses(), refreshQuickCounters()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Permanently Delete';
    }
  });

  await Promise.all([loadLicenses(), refreshQuickCounters()]);
});

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('open');
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('open');
}

async function refreshQuickCounters() {
  try {
    const res = await API.dashboardStats();
    const s = res.stats;
    const opBadge = document.getElementById('tab-op-count');
    const delBadge = document.getElementById('tab-del-count');
    if (opBadge) opBadge.textContent = `(${s.total_licenses})`;
    if (delBadge) delBadge.textContent = `(${s.deleted_licenses})`;
  } catch {
    // Non-blocking counter refresh
  }
}

async function loadLicenses(notify = false) {
  const search = document.getElementById('license-search').value.trim();
  const status = document.getElementById('license-status-filter').value;
  const tbody = document.getElementById('licenses-tbody');

  try {
    const res = await API.listLicenses({ search, status, limit: 200 });
    currentLicenses = res.licenses || [];
    // Prune any selected IDs no longer in the dataset
    const validIds = new Set(currentLicenses.map((l) => l.id));
    for (const id of [...selectedIds]) {
      if (!validIds.has(id)) selectedIds.delete(id);
    }

    renderLicensesTable(currentLicenses);
    syncSelectionUI();
    await refreshQuickCounters();
    if (notify) showToast('License list refreshed.', 'success');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state">${escapeHtml(err.message)}</td></tr>`;
    showToast(err.message, 'error');
  }
}

function renderLicensesTable(licenses) {
  const tbody = document.getElementById('licenses-tbody');
  if (licenses.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="10" class="empty-state">No licenses match your current filter criteria.</td></tr>';
    return;
  }

  tbody.innerHTML = licenses
    .map(
      (l) => `
      <tr>
        <td>
          <input type="checkbox" class="row-checkbox" data-id="${l.id}" ${selectedIds.has(l.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(l.license_key)}" />
        </td>
        <td>
          <span class="license-key-cell">
            ${escapeHtml(l.license_key)}
            <button type="button" class="copy-icon-btn" data-action="copy" data-key="${escapeHtml(l.license_key)}">Copy</button>
          </span>
        </td>
        <td>${escapeHtml(l.product_name || '—')}</td>
        <td>${escapeHtml(l.customer_name || '—')}</td>
        <td style="white-space:nowrap;">${escapeHtml(formatDate(l.created_at))}</td>
        <td style="white-space:nowrap;">${escapeHtml(formatDate(l.expires_at))}</td>
        <td>${l.max_devices}</td>
        <td><strong>${l.activations}</strong> / ${l.max_devices}</td>
        <td>${statusBadge(l.status)}</td>
        <td>
          <div class="actions-cell">
            <button type="button" class="btn btn-ghost btn-xs" data-action="details" data-id="${l.id}" title="View Details">Details</button>
            <button type="button" class="btn btn-ghost btn-xs" data-action="edit" data-id="${l.id}" title="Edit License">Edit</button>
            <button type="button" class="btn btn-ghost btn-xs" data-action="extend" data-id="${l.id}" title="Extend Expiration">Extend</button>
            <button type="button" class="btn btn-warning btn-xs" data-action="revoke" data-id="${l.id}" title="Revoke License" ${l.status === 'REVOKED' ? 'disabled' : ''}>Revoke</button>
            <button type="button" class="btn btn-secondary btn-xs" data-action="reset" data-id="${l.id}" title="Reset Device Activations">Reset</button>
            <button type="button" class="btn btn-danger btn-xs" data-action="delete" data-id="${l.id}" title="Delete License">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  // Bind row checkboxes
  tbody.querySelectorAll('.row-checkbox').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = parseInt(cb.dataset.id, 10);
      if (cb.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      syncSelectionUI();
    });
  });

  // Bind action buttons
  tbody.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleRowAction(btn.dataset.action, parseInt(btn.dataset.id, 10), btn.dataset.key));
  });
}

function syncSelectionUI() {
  const selectAllCb = document.getElementById('select-all-checkbox');
  const bulkBar = document.getElementById('bulk-action-bar');
  const bulkText = document.getElementById('bulk-selected-text');

  document.querySelectorAll('.row-checkbox').forEach((cb) => {
    cb.checked = selectedIds.has(parseInt(cb.dataset.id, 10));
  });

  if (currentLicenses.length > 0 && selectedIds.size === currentLicenses.length) {
    selectAllCb.checked = true;
    selectAllCb.indeterminate = false;
  } else if (selectedIds.size > 0) {
    selectAllCb.checked = false;
    selectAllCb.indeterminate = true;
  } else {
    selectAllCb.checked = false;
    selectAllCb.indeterminate = false;
  }

  if (selectedIds.size > 0) {
    bulkBar.classList.add('visible');
    bulkText.textContent = `${selectedIds.size} license(s) selected for bulk action`;
  } else {
    bulkBar.classList.remove('visible');
  }
}

async function handleRowAction(action, id, key) {
  if (action === 'copy') {
    copyToClipboard(key, `Copied ${key}`);
    return;
  }

  const lic = currentLicenses.find((l) => l.id === id);
  if (!lic) return;

  if (action === 'details') {
    await openDetailsModal(id);
  } else if (action === 'edit') {
    document.getElementById('edit-id').value = lic.id;
    document.getElementById('edit-key-display').textContent = lic.license_key;
    document.getElementById('edit-product').value = lic.product_name || '';
    document.getElementById('edit-customer').value = lic.customer_name || '';
    document.getElementById('edit-description').value = lic.description || '';
    document.getElementById('edit-max-devices').value = lic.max_devices;
    document.getElementById('edit-expires-at').value = lic.expires_at ? lic.expires_at.slice(0, 10) : '';
    openModal('modal-edit');
  } else if (action === 'extend') {
    document.getElementById('extend-id').value = lic.id;
    document.getElementById('extend-key-display').textContent = lic.license_key;
    document.getElementById('extend-current-exp').textContent = formatDate(lic.expires_at);
    document.getElementById('extend-days').value = 30;
    openModal('modal-extend');
  } else if (action === 'revoke') {
    const confirmed = window.confirm(`Revoke license ${lic.license_key}? Active devices will fail verification immediately.`);
    if (!confirmed) return;
    try {
      const res = await API.revokeLicense({ id: lic.id, reason: 'Revoked via admin dashboard' });
      showToast(res.message, 'warning');
      await loadLicenses();
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else if (action === 'reset') {
    const confirmed = window.confirm(`Reset all device activations for ${lic.license_key}?`);
    if (!confirmed) return;
    try {
      const res = await API.resetActivations({ id: lic.id });
      showToast(res.message, 'success');
      await loadLicenses();
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else if (action === 'delete') {
    openDeleteConfirmModal([{ id: lic.id, license_key: lic.license_key }]);
  }
}

function openDeleteConfirmModal(targets) {
  pendingDeleteTargets = targets;
  const title = document.getElementById('delete-modal-title');
  const desc = document.getElementById('delete-modal-desc');
  const listEl = document.getElementById('delete-keys-preview');
  const reasonEl = document.getElementById('delete-reason-input');

  title.textContent =
    targets.length === 1
      ? 'Confirm Permanent License Deletion'
      : `Confirm Bulk Deletion (${targets.length} Licenses)`;
  desc.textContent =
    'The following license(s) will be permanently removed from the operational database and archived in the historical deletion audit table:';
  listEl.innerHTML = targets.map((t) => `<div>${escapeHtml(t.license_key)}</div>`).join('');
  reasonEl.value = '';
  openModal('modal-delete');
}

async function openDetailsModal(id) {
  const bodyEl = document.getElementById('details-modal-body');
  bodyEl.innerHTML = '<div class="empty-state">Loading license details...</div>';
  openModal('modal-details');

  try {
    const res = await API.licenseDetails(id);
    const l = res.license;
    const devices = res.devices || [];
    const history = res.history || [];

    bodyEl.innerHTML = `
      <div class="detail-grid">
        <div class="detail-item">
          <div class="detail-label">License Key</div>
          <div class="detail-val input-mono" style="color:var(--purple-glow);">${escapeHtml(l.license_key)}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Status</div>
          <div class="detail-val">${statusBadge(l.status)}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Product</div>
          <div class="detail-val">${escapeHtml(l.product_name || '—')}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Customer</div>
          <div class="detail-val">${escapeHtml(l.customer_name || '—')}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Device Activations</div>
          <div class="detail-val">${l.activations} / ${l.max_devices}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Expiration</div>
          <div class="detail-val">${escapeHtml(formatDate(l.expires_at, true))}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Created At</div>
          <div class="detail-val">${escapeHtml(formatDate(l.created_at, true))}</div>
        </div>
        <div class="detail-item">
          <div class="detail-label">Description</div>
          <div class="detail-val">${escapeHtml(l.description || '—')}</div>
        </div>
      </div>

      <h4 style="margin:14px 0 8px; font-size:13px; color:#fff;">Activated Devices (${devices.length})</h4>
      ${
        devices.length === 0
          ? '<div style="color:var(--text-muted); font-size:12.5px; margin-bottom:14px;">No devices currently activated.</div>'
          : `<div class="table-wrap" style="margin-bottom:16px;">
              <table>
                <thead><tr><th>Device ID</th><th>Name</th><th>Activated</th><th>Last Verified</th><th>Action</th></tr></thead>
                <tbody>
                  ${devices
                    .map(
                      (d) => `
                    <tr>
                      <td class="input-mono">${escapeHtml(d.device_id)}</td>
                      <td>${escapeHtml(d.device_name || '—')}</td>
                      <td>${escapeHtml(formatDate(d.activated_at, true))}</td>
                      <td>${escapeHtml(formatDate(d.last_verified_at, true))}</td>
                      <td>
                        <button type="button" class="btn btn-danger btn-xs" data-deactivate-device="${escapeHtml(d.device_id)}" data-license-key="${escapeHtml(l.license_key)}">Deactivate</button>
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }

      <h4 style="margin:14px 0 8px; font-size:13px; color:#fff;">Recent Activation History</h4>
      ${
        history.length === 0
          ? '<div style="color:var(--text-muted); font-size:12.5px;">No activation events logged.</div>'
          : `<div class="activity-list">
              ${history
                .map(
                  (h) => `
                <div class="activity-item">
                  <div>
                    <div class="activity-action">${escapeHtml(h.event_type)}</div>
                    <div class="activity-details">Device: ${escapeHtml(h.device_id)} &middot; ${escapeHtml(h.details)}</div>
                  </div>
                  <div class="activity-time">${escapeHtml(formatDate(h.created_at, true))}</div>
                </div>
              `
                )
                .join('')}
            </div>`
      }
    `;

    bodyEl.querySelectorAll('[data-deactivate-device]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await API.deactivateDevice({
            license_key: btn.dataset.licenseKey,
            device_id: btn.dataset.deactivateDevice,
          });
          showToast('Device deactivated.', 'success');
          await Promise.all([openDetailsModal(id), loadLicenses()]);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    bodyEl.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
  }
}

async function loadDeletedHistory(notify = false) {
  const search = document.getElementById('deleted-search').value.trim();
  const tbody = document.getElementById('deleted-tbody');
  try {
    const res = await API.listDeletedLicenses(search);
    const items = res.deleted_licenses || [];
    if (items.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="empty-state">No deleted license records found in audit history.</td></tr>';
    } else {
      tbody.innerHTML = items
        .map(
          (d) => `
          <tr>
            <td class="input-mono" style="color:var(--purple-glow);">${escapeHtml(d.license_key)}</td>
            <td>${escapeHtml(d.product_name || '—')}</td>
            <td>${escapeHtml(d.customer_name || '—')}</td>
            <td>${statusBadge(d.previous_status)}</td>
            <td><strong>${escapeHtml(d.deleted_by_username)}</strong></td>
            <td>${escapeHtml(d.deletion_reason || '—')}</td>
            <td style="white-space:nowrap;">${escapeHtml(formatDate(d.deleted_at, true))}</td>
          </tr>
        `
        )
        .join('');
    }
    if (notify) showToast('Deleted license history refreshed.', 'success');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">${escapeHtml(err.message)}</td></tr>`;
    showToast(err.message, 'error');
  }
}

function exportCurrentTableCsv() {
  if (currentLicenses.length === 0) {
    showToast('No licenses available to export.', 'warning');
    return;
  }
  const headers = [
    'License Key',
    'Product',
    'Customer',
    'Created Date',
    'Expiration Date',
    'Device Limit',
    'Activations',
    'Status',
  ];
  const rows = currentLicenses.map((l) => [
    l.license_key,
    l.product_name,
    l.customer_name,
    l.created_at,
    l.expires_at || 'Lifetime',
    l.max_devices,
    l.activations,
    l.status,
  ]);
  exportRowsToCsv(`bihan-license-export-${Date.now()}.csv`, headers, rows);
  showToast(`Exported ${rows.length} license(s) to CSV.`, 'success');
}
