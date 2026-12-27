/**
 * BIHAN PREMIUM LICENSE MANAGER — Settings, Live API Tester & Audit Logs Controller
 */

import { API, getApiBaseUrl, setApiBaseUrl } from './api.js';
import { escapeHtml, formatDate, initProtectedPage, showToast } from './app.js';

document.addEventListener('DOMContentLoaded', async () => {
  const admin = await initProtectedPage();
  if (!admin) return;

  // Populate profile info
  document.getElementById('profile-username').textContent = admin.username;
  document.getElementById('profile-email').textContent = admin.email;
  document.getElementById('profile-role').textContent = admin.role;

  // API Endpoint configuration
  const apiUrlInput = document.getElementById('settings-api-url');
  apiUrlInput.value = getApiBaseUrl();

  document.getElementById('save-api-config-btn').addEventListener('click', async () => {
    setApiBaseUrl(apiUrlInput.value);
    try {
      const h = await API.health();
      showToast(`Connected: ${h.service}`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Change Password
  document.getElementById('change-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const current_password = document.getElementById('current-password').value;
    const new_password = document.getElementById('new-password').value;
    const confirm_password = document.getElementById('confirm-password').value;

    if (new_password !== confirm_password) {
      showToast('New passwords do not match.', 'error');
      return;
    }

    try {
      const res = await API.changePassword({ current_password, new_password });
      e.target.reset();
      showToast(res.message, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Live License API Tester (Activate / Verify / Deactivate)
  const testOutput = document.getElementById('api-test-output');
  const getTestPayload = () => ({
    license_key: document.getElementById('test-license-key').value.trim(),
    device_id: document.getElementById('test-device-id').value.trim(),
    device_name: document.getElementById('test-device-name').value.trim(),
  });

  async function runApiTest(fn) {
    testOutput.textContent = 'Sending request...';
    try {
      const res = await fn(getTestPayload());
      testOutput.textContent = JSON.stringify(res, null, 2);
      showToast('API request succeeded.', 'success');
    } catch (err) {
      testOutput.textContent = JSON.stringify(
        err.data || { success: false, error: err.message },
        null,
        2
      );
      showToast(err.message, 'warning');
    }
  }

  document.getElementById('btn-test-activate').addEventListener('click', () => runApiTest(API.activateLicense));
  document.getElementById('btn-test-verify').addEventListener('click', () => runApiTest(API.verifyLicense));
  document.getElementById('btn-test-deactivate').addEventListener('click', () => runApiTest(API.deactivateDevice));

  await loadAuditLogs();
  document.getElementById('refresh-audit-btn').addEventListener('click', () => loadAuditLogs(true));
});

async function loadAuditLogs(notify = false) {
  const tbody = document.getElementById('audit-logs-tbody');
  try {
    const res = await API.listAuditLogs(50);
    const logs = res.audit_logs || [];
    if (logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No audit logs recorded yet.</td></tr>';
    } else {
      tbody.innerHTML = logs
        .map(
          (log) => `
          <tr>
            <td style="white-space:nowrap;">${escapeHtml(formatDate(log.created_at, true))}</td>
            <td><strong>${escapeHtml(log.admin_username)}</strong></td>
            <td class="input-mono" style="color:var(--purple-glow);">${escapeHtml(log.action)}</td>
            <td>${escapeHtml(log.target_id ? `${log.target_type}: ${log.target_id}` : log.target_type)}</td>
            <td>${escapeHtml(log.details)}</td>
          </tr>
        `
        )
        .join('');
    }
    if (notify) showToast('Audit logs refreshed.', 'success');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">${escapeHtml(err.message)}</td></tr>`;
  }
}
