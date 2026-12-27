/**
 * BIHAN PREMIUM LICENSE MANAGER — Login & First-Admin Setup Controller
 */

import { API, getApiBaseUrl, saveAuthSession, setApiBaseUrl } from './api.js';
import { showToast } from './app.js';

document.addEventListener('DOMContentLoaded', async () => {
  const loginForm = document.getElementById('login-form');
  const setupForm = document.getElementById('setup-form');
  const authAlert = document.getElementById('auth-alert');
  const apiUrlInput = document.getElementById('api-url-input');
  const saveApiBtn = document.getElementById('save-api-url-btn');
  const modeTitle = document.getElementById('auth-mode-title');
  const modeSubtitle = document.getElementById('auth-mode-subtitle');

  if (apiUrlInput) {
    apiUrlInput.value = getApiBaseUrl();
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get('expired') === '1') {
    showAlert('Your session has expired. Please sign in again.', 'error');
  } else if (params.get('logged_out') === '1') {
    showAlert('You have been securely logged out.', 'info');
  }

  function showAlert(msg, type = 'error') {
    if (!authAlert) return;
    authAlert.textContent = msg;
    authAlert.className = `alert alert-${type}`;
    authAlert.style.display = 'block';
  }

  function clearAlert() {
    if (authAlert) authAlert.style.display = 'none';
  }

  async function checkSetupState() {
    try {
      const res = await API.setupStatus();
      if (res.needs_setup) {
        loginForm.style.display = 'none';
        setupForm.style.display = 'block';
        modeTitle.textContent = 'INITIAL ADMIN SETUP';
        modeSubtitle.textContent = 'Create the first SUPER_ADMIN account using your Cloudflare SETUP_SECRET.';
      } else {
        loginForm.style.display = 'block';
        setupForm.style.display = 'none';
        modeTitle.textContent = 'ADMINISTRATOR LOGIN';
        modeSubtitle.textContent = 'Sign in to BIHAN PREMIUM LICENSE MANAGER';
      }
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  if (saveApiBtn) {
    saveApiBtn.addEventListener('click', async () => {
      setApiBaseUrl(apiUrlInput.value);
      showToast('API endpoint saved. Checking server status...', 'info');
      clearAlert();
      await checkSetupState();
    });
  }

  if (setupForm) {
    setupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlert();
      const btn = setupForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Creating Administrator...';

      try {
        await API.setupFirstAdmin({
          setup_secret: document.getElementById('setup-secret').value,
          username: document.getElementById('setup-username').value.trim(),
          email: document.getElementById('setup-email').value.trim(),
          password: document.getElementById('setup-password').value,
        });
        showAlert('Administrator created successfully! Please sign in below.', 'success');
        setupForm.reset();
        await checkSetupState();
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Initialize Super Admin';
      }
    });
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlert();
      const btn = loginForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Authenticating...';

      try {
        const res = await API.login({
          username: document.getElementById('login-username').value.trim(),
          password: document.getElementById('login-password').value,
        });
        saveAuthSession(res, true);
        window.location.href = 'dashboard.html';
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In to Dashboard';
      }
    });
  }

  await checkSetupState();
});
