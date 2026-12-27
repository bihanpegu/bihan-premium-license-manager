/**
 * BIHAN PREMIUM LICENSE MANAGER — License Key Generator Controller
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

let lastGeneratedBatch = [];

document.addEventListener('DOMContentLoaded', async () => {
  const admin = await initProtectedPage();
  if (!admin) return;

  const prefixInput = document.getElementById('gen-prefix');
  const segmentsInput = document.getElementById('gen-segments');
  const segLenInput = document.getElementById('gen-segment-length');
  const countInput = document.getElementById('gen-count');
  const expPresetSelect = document.getElementById('gen-exp-preset');
  const customDateGroup = document.getElementById('custom-date-group');
  const customDateInput = document.getElementById('gen-custom-date');
  const maxDevicesInput = document.getElementById('gen-max-devices');
  const productInput = document.getElementById('gen-product');
  const customerInput = document.getElementById('gen-customer');
  const descInput = document.getElementById('gen-description');
  const previewCode = document.getElementById('key-format-preview');

  const btnGenerateSingle = document.getElementById('btn-generate-single');
  const btnGenerateMultiple = document.getElementById('btn-generate-multiple');
  const btnCopyFirst = document.getElementById('btn-copy-first');
  const btnCopyAll = document.getElementById('btn-copy-all');
  const btnExportCsv = document.getElementById('btn-export-csv');
  const btnViewGenerated = document.getElementById('btn-view-generated');

  function updatePreview() {
    const prefix = (prefixInput.value || 'BIHAN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'BIHAN';
    const segs = Math.min(Math.max(parseInt(segmentsInput.value, 10) || 4, 2), 6);
    const len = Math.min(Math.max(parseInt(segLenInput.value, 10) || 4, 3), 8);
    const parts = [prefix];
    for (let i = 0; i < segs; i++) parts.push('X'.repeat(len));
    previewCode.textContent = parts.join('-');
  }

  [prefixInput, segmentsInput, segLenInput].forEach((el) => {
    el.addEventListener('input', updatePreview);
  });

  expPresetSelect.addEventListener('change', () => {
    customDateGroup.style.display = expPresetSelect.value === 'custom' ? 'flex' : 'none';
  });

  updatePreview();

  async function runGeneration(quantity) {
    const payload = {
      count: quantity,
      prefix: prefixInput.value.trim() || 'BIHAN',
      segments: parseInt(segmentsInput.value, 10) || 4,
      segment_length: parseInt(segLenInput.value, 10) || 4,
      max_devices: parseInt(maxDevicesInput.value, 10) || 1,
      product_name: productInput.value.trim(),
      customer_name: customerInput.value.trim(),
      description: descInput.value.trim(),
    };

    const preset = expPresetSelect.value;
    if (preset === 'custom') {
      if (!customDateInput.value) {
        showToast('Please select a custom expiration date.', 'warning');
        return;
      }
      payload.expires_at = new Date(`${customDateInput.value}T23:59:59.000Z`).toISOString();
    } else if (preset !== 'lifetime') {
      payload.expiration_days = parseInt(preset, 10);
    }

    btnGenerateSingle.disabled = true;
    btnGenerateMultiple.disabled = true;

    try {
      const res = await API.generateLicenses(payload);
      lastGeneratedBatch = res.licenses || [];
      renderGeneratedKeys(lastGeneratedBatch);
      showToast(`Generated and saved ${lastGeneratedBatch.length} unique license key(s).`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btnGenerateSingle.disabled = false;
      btnGenerateMultiple.disabled = false;
    }
  }

  btnGenerateSingle.addEventListener('click', () => runGeneration(1));

  btnGenerateMultiple.addEventListener('click', () => {
    const qty = parseInt(countInput.value, 10);
    if (!Number.isFinite(qty) || qty < 1 || qty > 500) {
      showToast('Bulk quantity must be between 1 and 500.', 'warning');
      return;
    }
    runGeneration(qty);
  });

  btnCopyFirst.addEventListener('click', () => {
    if (lastGeneratedBatch.length === 0) {
      showToast('Generate at least one license key first.', 'warning');
      return;
    }
    copyToClipboard(lastGeneratedBatch[0].license_key, `Copied ${lastGeneratedBatch[0].license_key}`);
  });

  btnCopyAll.addEventListener('click', () => {
    if (lastGeneratedBatch.length === 0) {
      showToast('No generated keys to copy.', 'warning');
      return;
    }
    const all = lastGeneratedBatch.map((k) => k.license_key).join('\n');
    copyToClipboard(all, `Copied ${lastGeneratedBatch.length} license key(s)`);
  });

  btnExportCsv.addEventListener('click', () => {
    if (lastGeneratedBatch.length === 0) {
      showToast('No generated keys to export.', 'warning');
      return;
    }
    const headers = [
      'License Key',
      'Product',
      'Customer',
      'Max Devices',
      'Status',
      'Created Date',
      'Expiration Date',
      'Description',
    ];
    const rows = lastGeneratedBatch.map((k) => [
      k.license_key,
      k.product_name,
      k.customer_name,
      k.max_devices,
      k.status,
      k.created_at,
      k.expires_at || 'Lifetime',
      k.description,
    ]);
    exportRowsToCsv(`bihan-licenses-${Date.now()}.csv`, headers, rows);
    showToast(`Exported ${rows.length} license(s) to CSV.`, 'success');
  });

  btnViewGenerated.addEventListener('click', () => {
    const section = document.getElementById('generated-output-panel');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth' });
    }
    if (lastGeneratedBatch.length === 0) {
      window.location.href = 'licenses.html';
    }
  });
});

function renderGeneratedKeys(keys) {
  const tbody = document.getElementById('generated-keys-tbody');
  const badgeCount = document.getElementById('generated-count-badge');
  if (badgeCount) badgeCount.textContent = `${keys.length} key(s)`;

  if (!tbody) return;
  if (keys.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No keys generated in this session yet.</td></tr>';
    return;
  }

  tbody.innerHTML = keys
    .map(
      (k) => `
      <tr>
        <td>
          <span class="license-key-cell">
            ${escapeHtml(k.license_key)}
            <button type="button" class="copy-icon-btn" data-copy-key="${escapeHtml(k.license_key)}">Copy</button>
          </span>
        </td>
        <td>${escapeHtml(k.product_name || '—')}</td>
        <td>${escapeHtml(k.customer_name || '—')}</td>
        <td>${k.max_devices}</td>
        <td>${escapeHtml(formatDate(k.expires_at))}</td>
        <td>${statusBadge(k.status)}</td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('[data-copy-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      copyToClipboard(btn.dataset.copyKey, `Copied ${btn.dataset.copyKey}`);
    });
  });
}
