-- ============================================================================
-- BIHAN PREMIUM LICENSE MANAGER — Cloudflare D1 (SQLite) Database Schema
-- ============================================================================
PRAGMA foreign_keys = ON;

-- 1. Administrators Table
CREATE TABLE IF NOT EXISTS administrators (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'SUPER_ADMIN' CHECK(role IN ('SUPER_ADMIN', 'ADMIN')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT DEFAULT NULL,
    last_login_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_administrators_username ON administrators(username);
CREATE INDEX IF NOT EXISTS idx_administrators_email ON administrators(email);

-- 1b. Admin Sessions Table (Secure Server-Side Sessions + CSRF Token Binding)
CREATE TABLE IF NOT EXISTS admin_sessions (
    id TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    csrf_token TEXT NOT NULL,
    ip_address TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (admin_id) REFERENCES administrators(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_id ON admin_sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at);

-- 2. Operational Licenses Table
CREATE TABLE IF NOT EXISTS licenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    license_key TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL DEFAULT 'BIHAN',
    product_name TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    max_devices INTEGER NOT NULL DEFAULT 1 CHECK(max_devices >= 1 AND max_devices <= 10000),
    status TEXT NOT NULL DEFAULT 'UNUSED' CHECK(status IN ('ACTIVE', 'UNUSED', 'EXPIRED', 'REVOKED')),
    expires_at TEXT DEFAULT NULL,
    created_by INTEGER DEFAULT NULL,
    revoked_at TEXT DEFAULT NULL,
    revoke_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (created_by) REFERENCES administrators(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_key ON licenses(license_key);
CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);
CREATE INDEX IF NOT EXISTS idx_licenses_expires_at ON licenses(expires_at);
CREATE INDEX IF NOT EXISTS idx_licenses_created_at ON licenses(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_licenses_customer ON licenses(customer_name);
CREATE INDEX IF NOT EXISTS idx_licenses_product ON licenses(product_name);

-- 3. Device Activations Table
CREATE TABLE IF NOT EXISTS device_activations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    license_id INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    activated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_verified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(license_id, device_id),
    FOREIGN KEY (license_id) REFERENCES licenses(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_device_activations_license_id ON device_activations(license_id);
CREATE INDEX IF NOT EXISTS idx_device_activations_device_id ON device_activations(device_id);

-- 4. Activation History Table
CREATE TABLE IF NOT EXISTS activation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    license_id INTEGER DEFAULT NULL,
    license_key TEXT NOT NULL,
    device_id TEXT NOT NULL DEFAULT '',
    event_type TEXT NOT NULL CHECK(event_type IN ('ACTIVATE', 'VERIFY', 'DEACTIVATE', 'RESET', 'FAILED_LIMIT', 'FAILED_STATUS')),
    ip_address TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (license_id) REFERENCES licenses(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_activation_history_license_id ON activation_history(license_id);
CREATE INDEX IF NOT EXISTS idx_activation_history_license_key ON activation_history(license_key);
CREATE INDEX IF NOT EXISTS idx_activation_history_created_at ON activation_history(created_at DESC);

-- 5. Deleted Licenses Audit History Table (Separate from operational licenses)
CREATE TABLE IF NOT EXISTS deleted_licenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_license_id INTEGER NOT NULL,
    license_key TEXT NOT NULL,
    product_name TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    max_devices INTEGER NOT NULL DEFAULT 1,
    activations_at_deletion INTEGER NOT NULL DEFAULT 0,
    previous_status TEXT NOT NULL,
    original_created_at TEXT NOT NULL,
    original_expires_at TEXT DEFAULT NULL,
    deleted_by_admin_id INTEGER DEFAULT NULL,
    deleted_by_username TEXT NOT NULL,
    deletion_reason TEXT NOT NULL DEFAULT '',
    deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (deleted_by_admin_id) REFERENCES administrators(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_deleted_licenses_key ON deleted_licenses(license_key);
CREATE INDEX IF NOT EXISTS idx_deleted_licenses_deleted_at ON deleted_licenses(deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deleted_licenses_admin ON deleted_licenses(deleted_by_username);

-- 6. Audit Logs Table
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER DEFAULT NULL,
    admin_username TEXT NOT NULL DEFAULT 'SYSTEM',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (admin_id) REFERENCES administrators(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON audit_logs(admin_id);

-- 7. Rate Limits Table (D1-backed sliding window limiter)
CREATE TABLE IF NOT EXISTS rate_limits (
    rate_key TEXT PRIMARY KEY,
    request_count INTEGER NOT NULL DEFAULT 1,
    window_start INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits(window_start);
