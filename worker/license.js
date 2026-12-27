/**
 * BIHAN PREMIUM LICENSE MANAGER — License & Activation Engine
 * Handles CSPRNG license generation, bulk generation, listing, details,
 * editing, extension, revocation, activation, verification, deactivation,
 * activation reset, and transactional single/bulk deletion with audit history.
 */

import { getClientIp, logAudit, nowIso, sanitizeString } from './auth.js';

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Unambiguous uppercase alphanumeric

/**
 * Generates a cryptographically secure random string of given length.
 */
function secureRandomSegment(length) {
  const alphabetLen = KEY_ALPHABET.length; // 32 (power of 2 -> zero modulo bias!)
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += KEY_ALPHABET[bytes[i] & 31];
  }
  return out;
}

/**
 * Builds a license key matching PREFIX-XXXX-XXXX-XXXX-XXXX (default).
 */
export function generateFormattedKey(prefix = 'BIHAN', segments = 4, segmentLength = 4) {
  const cleanPrefix = prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'BIHAN';
  const parts = [cleanPrefix];
  for (let i = 0; i < segments; i++) {
    parts.push(secureRandomSegment(segmentLength));
  }
  return parts.join('-');
}

/**
 * Automatically transitions ACTIVE or UNUSED licenses past expires_at to EXPIRED.
 */
export async function syncExpiredLicenses(db) {
  const now = nowIso();
  await db
    .prepare(
      `UPDATE licenses
       SET status = 'EXPIRED', updated_at = ?
       WHERE status IN ('ACTIVE', 'UNUSED')
         AND expires_at IS NOT NULL
         AND expires_at <= ?`
    )
    .bind(now, now)
    .run();
}

/**
 * POST /api/license/generate (Admin)
 */
export async function handleGenerateLicenses(request, env, admin, body) {
  const ip = getClientIp(request);
  const count = Math.min(Math.max(parseInt(body.count ?? 1, 10) || 1, 1), 500);
  const prefix = sanitizeString(body.prefix || 'BIHAN', 12).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BIHAN';
  const segments = Math.min(Math.max(parseInt(body.segments ?? 4, 10) || 4, 2), 6);
  const segmentLength = Math.min(Math.max(parseInt(body.segment_length ?? 4, 10) || 4, 3), 8);
  const maxDevices = Math.min(Math.max(parseInt(body.max_devices ?? 1, 10) || 1, 1), 10000);
  const customerName = sanitizeString(body.customer_name || '', 120);
  const productName = sanitizeString(body.product_name || '', 120);
  const description = sanitizeString(body.description || '', 500);

  // Determine expiration timestamp
  let expiresAt = null;
  if (body.expires_at) {
    const parsed = new Date(body.expires_at);
    if (Number.isNaN(parsed.getTime())) {
      return { status: 400, body: { success: false, error: 'Invalid expiration date format.' } };
    }
    expiresAt = parsed.toISOString();
  } else if (body.expiration_days !== undefined && body.expiration_days !== null && body.expiration_days !== '') {
    const days = parseInt(body.expiration_days, 10);
    if (!Number.isFinite(days) || days < 0 || days > 36500) {
      return { status: 400, body: { success: false, error: 'Expiration days must be between 0 (lifetime) and 36500.' } };
    }
    if (days > 0) {
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }
  }

  const now = nowIso();
  const generatedKeys = [];
  const generatedSet = new Set();
  const maxAttempts = count * 5;
  let attempts = 0;

  while (generatedKeys.length < count && attempts < maxAttempts) {
    attempts++;
    const candidate = generateFormattedKey(prefix, segments, segmentLength);
    if (generatedSet.has(candidate)) continue;

    // Duplicate prevention against operational and historical deleted keys
    const existing = await env.DB.prepare(
      `SELECT 1 AS found FROM licenses WHERE license_key = ?
       UNION ALL
       SELECT 1 AS found FROM deleted_licenses WHERE license_key = ?
       LIMIT 1`
    )
      .bind(candidate, candidate)
      .first();

    if (existing) continue;
    generatedSet.add(candidate);
    generatedKeys.push(candidate);
  }

  if (generatedKeys.length < count) {
    return {
      status: 500,
      body: { success: false, error: 'Unable to generate requested number of unique license keys. Try increasing key length.' },
    };
  }

  const statements = generatedKeys.map((key) =>
    env.DB.prepare(
      `INSERT INTO licenses (
         license_key, prefix, product_name, customer_name, description,
         max_devices, status, expires_at, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'UNUSED', ?, ?, ?, ?)`
    ).bind(key, prefix, productName, customerName, description, maxDevices, expiresAt, admin.id, now, now)
  );

  // Batch inserts in chunks of 50 to stay well within D1 batch limits
  for (let i = 0; i < statements.length; i += 50) {
    await env.DB.batch(statements.slice(i, i + 50));
  }

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: count > 1 ? 'LICENSE_BULK_GENERATED' : 'LICENSE_GENERATED',
    targetType: 'LICENSE',
    targetId: count === 1 ? generatedKeys[0] : `${count} keys`,
    details: `Generated ${count} license(s) [prefix=${prefix}, product=${productName || 'N/A'}, max_devices=${maxDevices}]`,
    ipAddress: ip,
  });

  // Fetch inserted records to return full objects
  const createdRecords = [];
  for (const key of generatedKeys) {
    createdRecords.push({
      license_key: key,
      prefix,
      product_name: productName,
      customer_name: customerName,
      description,
      max_devices: maxDevices,
      activations: 0,
      status: 'UNUSED',
      expires_at: expiresAt,
      created_at: now,
    });
  }

  return {
    status: 201,
    body: {
      success: true,
      count: createdRecords.length,
      licenses: createdRecords,
    },
  };
}

/**
 * GET /api/license/list (Admin)
 */
export async function handleListLicenses(env, url) {
  await syncExpiredLicenses(env.DB);

  const search = sanitizeString(url.searchParams.get('search') || '', 120);
  const status = sanitizeString(url.searchParams.get('status') || '', 20).toUpperCase();
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 500);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);

  const conditions = [];
  const bindings = [];

  if (status && ['ACTIVE', 'UNUSED', 'EXPIRED', 'REVOKED'].includes(status)) {
    conditions.push('l.status = ?');
    bindings.push(status);
  }

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(l.license_key LIKE ? OR l.customer_name LIKE ? OR l.product_name LIKE ? OR l.description LIKE ?)'
    );
    bindings.push(like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM licenses l ${whereClause}`)
    .bind(...bindings)
    .first();

  const rows = await env.DB.prepare(
    `SELECT l.id, l.license_key, l.prefix, l.product_name, l.customer_name, l.description,
            l.max_devices, l.status, l.expires_at, l.revoked_at, l.revoke_reason,
            l.created_at, l.updated_at,
            COUNT(d.id) AS activations
     FROM licenses l
     LEFT JOIN device_activations d ON d.license_id = l.id
     ${whereClause}
     GROUP BY l.id
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, limit, offset)
    .all();

  return {
    status: 200,
    body: {
      success: true,
      total: totalRow?.total || 0,
      limit,
      offset,
      licenses: rows.results || [],
    },
  };
}

/**
 * GET /api/license/details?id=... or ?key=... (Admin)
 */
export async function handleLicenseDetails(env, url) {
  await syncExpiredLicenses(env.DB);

  const idParam = url.searchParams.get('id');
  const keyParam = sanitizeString(url.searchParams.get('key') || url.searchParams.get('license_key') || '', 120);

  if (!idParam && !keyParam) {
    return { status: 400, body: { success: false, error: 'Provide either id or key query parameter.' } };
  }

  let license;
  if (idParam) {
    license = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?')
      .bind(parseInt(idParam, 10))
      .first();
  } else {
    license = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?')
      .bind(keyParam)
      .first();
  }

  if (!license) {
    return { status: 404, body: { success: false, error: 'License not found.' } };
  }

  const [devicesRes, historyRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, device_id, device_name, ip_address, activated_at, last_verified_at
       FROM device_activations
       WHERE license_id = ?
       ORDER BY activated_at DESC`
    )
      .bind(license.id)
      .all(),
    env.DB.prepare(
      `SELECT id, device_id, event_type, ip_address, details, created_at
       FROM activation_history
       WHERE license_id = ? OR license_key = ?
       ORDER BY created_at DESC
       LIMIT 30`
    )
      .bind(license.id, license.license_key)
      .all(),
  ]);

  const devices = devicesRes.results || [];

  return {
    status: 200,
    body: {
      success: true,
      license: {
        ...license,
        activations: devices.length,
      },
      devices,
      history: historyRes.results || [],
    },
  };
}

/**
 * POST /api/license/update (Admin)
 * Supports editing fields and extending expiration.
 */
export async function handleUpdateLicense(request, env, admin, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);

  const license = await findLicenseByIdOrKey(env.DB, body.id, body.license_key);
  if (!license) {
    return { status: 404, body: { success: false, error: 'License not found.' } };
  }

  const productName =
    body.product_name !== undefined ? sanitizeString(body.product_name, 120) : license.product_name;
  const customerName =
    body.customer_name !== undefined ? sanitizeString(body.customer_name, 120) : license.customer_name;
  const description =
    body.description !== undefined ? sanitizeString(body.description, 500) : license.description;

  let maxDevices = license.max_devices;
  if (body.max_devices !== undefined) {
    const parsedMax = parseInt(body.max_devices, 10);
    if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > 10000) {
      return { status: 400, body: { success: false, error: 'max_devices must be between 1 and 10000.' } };
    }
    maxDevices = parsedMax;
  }

  let expiresAt = license.expires_at;
  if (body.extend_days !== undefined && body.extend_days !== null && body.extend_days !== '') {
    const extendDays = parseInt(body.extend_days, 10);
    if (!Number.isFinite(extendDays) || extendDays < 1 || extendDays > 36500) {
      return { status: 400, body: { success: false, error: 'extend_days must be between 1 and 36500.' } };
    }
    const baseTime =
      license.expires_at && new Date(license.expires_at).getTime() > Date.now()
        ? new Date(license.expires_at).getTime()
        : Date.now();
    expiresAt = new Date(baseTime + extendDays * 24 * 60 * 60 * 1000).toISOString();
  } else if (body.expires_at !== undefined) {
    if (body.expires_at === null || body.expires_at === '') {
      expiresAt = null; // Lifetime
    } else {
      const parsedDate = new Date(body.expires_at);
      if (Number.isNaN(parsedDate.getTime())) {
        return { status: 400, body: { success: false, error: 'Invalid expires_at date.' } };
      }
      expiresAt = parsedDate.toISOString();
    }
  }

  // Recompute status if expiration was extended on an EXPIRED license or explicitly restored
  const actCountRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM device_activations WHERE license_id = ?'
  )
    .bind(license.id)
    .first();
  const activeCount = actCountRow?.cnt || 0;

  let newStatus = license.status;
  const now = nowIso();

  if (body.status && ['ACTIVE', 'UNUSED', 'REVOKED'].includes(String(body.status).toUpperCase())) {
    const reqStatus = String(body.status).toUpperCase();
    newStatus = reqStatus;
  } else if (license.status === 'EXPIRED' && (!expiresAt || expiresAt > now)) {
    newStatus = activeCount > 0 ? 'ACTIVE' : 'UNUSED';
  } else if (newStatus !== 'REVOKED' && expiresAt && expiresAt <= now) {
    newStatus = 'EXPIRED';
  }

  await env.DB.prepare(
    `UPDATE licenses
     SET product_name = ?, customer_name = ?, description = ?, max_devices = ?,
         expires_at = ?, status = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(productName, customerName, description, maxDevices, expiresAt, newStatus, now, license.id)
    .run();

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: body.extend_days ? 'LICENSE_EXTENDED' : 'LICENSE_UPDATED',
    targetType: 'LICENSE',
    targetId: license.license_key,
    details: body.extend_days
      ? `Extended expiration by ${body.extend_days} day(s) to ${expiresAt}`
      : `Updated license metadata/settings (max_devices=${maxDevices}, status=${newStatus})`,
    ipAddress: ip,
  });

  const updated = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?').bind(license.id).first();

  return {
    status: 200,
    body: {
      success: true,
      message: body.extend_days ? 'License expiration extended.' : 'License updated successfully.',
      license: { ...updated, activations: activeCount },
    },
  };
}

/**
 * POST /api/license/revoke (Admin)
 */
export async function handleRevokeLicense(request, env, admin, body) {
  const ip = getClientIp(request);
  const license = await findLicenseByIdOrKey(env.DB, body.id, body.license_key);
  if (!license) {
    return { status: 404, body: { success: false, error: 'License not found.' } };
  }

  const reason = sanitizeString(body.reason || 'Revoked by administrator', 255);
  const now = nowIso();

  await env.DB.prepare(
    `UPDATE licenses
     SET status = 'REVOKED', revoked_at = ?, revoke_reason = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(now, reason, now, license.id)
    .run();

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: 'LICENSE_REVOKED',
    targetType: 'LICENSE',
    targetId: license.license_key,
    details: reason,
    ipAddress: ip,
  });

  return {
    status: 200,
    body: {
      success: true,
      message: `License ${license.license_key} has been revoked.`,
      license_key: license.license_key,
      status: 'REVOKED',
    },
  };
}

/**
 * POST /api/license/reset-activations (Admin)
 */
export async function handleResetActivations(request, env, admin, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);
  const license = await findLicenseByIdOrKey(env.DB, body.id, body.license_key);
  if (!license) {
    return { status: 404, body: { success: false, error: 'License not found.' } };
  }

  const now = nowIso();
  const nextStatus = license.status === 'ACTIVE' ? 'UNUSED' : license.status;

  await env.DB.batch([
    env.DB.prepare('DELETE FROM device_activations WHERE license_id = ?').bind(license.id),
    env.DB.prepare('UPDATE licenses SET status = ?, updated_at = ? WHERE id = ?').bind(
      nextStatus,
      now,
      license.id
    ),
    env.DB.prepare(
      `INSERT INTO activation_history (license_id, license_key, device_id, event_type, ip_address, details, created_at)
       VALUES (?, ?, 'ALL', 'RESET', ?, ?, ?)`
    ).bind(license.id, license.license_key, ip, `Activations reset by ${admin.username}`, now),
  ]);

  await logAudit(env.DB, {
    adminId: admin.id,
    adminUsername: admin.username,
    action: 'ACTIVATIONS_RESET',
    targetType: 'LICENSE',
    targetId: license.license_key,
    details: 'All device activations cleared',
    ipAddress: ip,
  });

  return {
    status: 200,
    body: {
      success: true,
      message: `Device activations reset for ${license.license_key}.`,
      license_key: license.license_key,
      status: nextStatus,
      activations: 0,
    },
  };
}

/**
 * POST /api/license/delete (Admin — Transactional Delete + Audit History)
 */
export async function handleDeleteLicense(request, env, admin, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);
  const license = await findLicenseByIdOrKey(env.DB, body.id, body.license_key);
  if (!license) {
    return { status: 404, body: { success: false, error: 'License not found.' } };
  }

  const reason = sanitizeString(body.reason || 'Deleted by administrator', 255);
  const now = nowIso();

  const actRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM device_activations WHERE license_id = ?'
  )
    .bind(license.id)
    .first();
  const activationsAtDeletion = actRow?.cnt || 0;

  // Atomic D1 batch transaction: record deletion history, permanently remove operational license, log audit
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO deleted_licenses (
         original_license_id, license_key, product_name, customer_name, description,
         max_devices, activations_at_deletion, previous_status, original_created_at,
         original_expires_at, deleted_by_admin_id, deleted_by_username, deletion_reason,
         deleted_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      license.id,
      license.license_key,
      license.product_name,
      license.customer_name,
      license.description,
      license.max_devices,
      activationsAtDeletion,
      license.status,
      license.created_at,
      license.expires_at,
      admin.id,
      admin.username,
      reason,
      now,
      now
    ),
    env.DB.prepare('DELETE FROM device_activations WHERE license_id = ?').bind(license.id),
    env.DB.prepare('DELETE FROM licenses WHERE id = ?').bind(license.id),
    env.DB.prepare(
      `INSERT INTO audit_logs (admin_id, admin_username, action, target_type, target_id, details, ip_address, created_at)
       VALUES (?, ?, 'LICENSE_DELETED', 'LICENSE', ?, ?, ?, ?)`
    ).bind(
      admin.id,
      admin.username,
      license.license_key,
      `Permanently deleted license (previous_status=${license.status}, reason=${reason})`,
      ip,
      now
    ),
  ]);

  return {
    status: 200,
    body: {
      success: true,
      message: `License ${license.license_key} permanently deleted and archived in deletion history.`,
      deleted_license_key: license.license_key,
      status: 'DELETED',
    },
  };
}

/**
 * POST /api/license/bulk-delete (Admin — Transactional Bulk Delete + Audit History)
 */
export async function handleBulkDeleteLicenses(request, env, admin, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);

  const ids = Array.isArray(body.ids) ? body.ids.map((x) => parseInt(x, 10)).filter(Number.isFinite) : [];
  const keys = Array.isArray(body.license_keys)
    ? body.license_keys.map((k) => sanitizeString(String(k), 120)).filter(Boolean)
    : [];

  if (ids.length === 0 && keys.length === 0) {
    return { status: 400, body: { success: false, error: 'Provide ids or license_keys array for bulk deletion.' } };
  }

  if (ids.length + keys.length > 200) {
    return { status: 400, body: { success: false, error: 'Maximum 200 licenses per bulk deletion request.' } };
  }

  const reason = sanitizeString(body.reason || 'Bulk deleted by administrator', 255);
  const now = nowIso();

  // Fetch all matching operational licenses with their current activation counts
  const placeholders =
    ids.length > 0
      ? `l.id IN (${ids.map(() => '?').join(',')})`
      : `l.license_key IN (${keys.map(() => '?').join(',')})`;
  const queryBindings = ids.length > 0 ? ids : keys;

  const foundRes = await env.DB.prepare(
    `SELECT l.*, COUNT(d.id) AS activations_at_deletion
     FROM licenses l
     LEFT JOIN device_activations d ON d.license_id = l.id
     WHERE ${placeholders}
     GROUP BY l.id`
  )
    .bind(...queryBindings)
    .all();

  const targets = foundRes.results || [];
  if (targets.length === 0) {
    return { status: 404, body: { success: false, error: 'No matching licenses found to delete.' } };
  }

  const statements = [];
  for (const lic of targets) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO deleted_licenses (
           original_license_id, license_key, product_name, customer_name, description,
           max_devices, activations_at_deletion, previous_status, original_created_at,
           original_expires_at, deleted_by_admin_id, deleted_by_username, deletion_reason,
           deleted_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        lic.id,
        lic.license_key,
        lic.product_name,
        lic.customer_name,
        lic.description,
        lic.max_devices,
        lic.activations_at_deletion || 0,
        lic.status,
        lic.created_at,
        lic.expires_at,
        admin.id,
        admin.username,
        reason,
        now,
        now
      )
    );
    statements.push(env.DB.prepare('DELETE FROM device_activations WHERE license_id = ?').bind(lic.id));
    statements.push(env.DB.prepare('DELETE FROM licenses WHERE id = ?').bind(lic.id));
  }

  const deletedKeys = targets.map((t) => t.license_key);
  statements.push(
    env.DB.prepare(
      `INSERT INTO audit_logs (admin_id, admin_username, action, target_type, target_id, details, ip_address, created_at)
       VALUES (?, ?, 'LICENSE_BULK_DELETED', 'LICENSE', ?, ?, ?, ?)`
    ).bind(
      admin.id,
      admin.username,
      `${deletedKeys.length} licenses`,
      `Bulk deleted ${deletedKeys.length} license(s): ${deletedKeys.slice(0, 10).join(', ')}${deletedKeys.length > 10 ? '...' : ''} (reason=${reason})`,
      ip,
      now
    )
  );

  // Execute transactionally
  await env.DB.batch(statements);

  return {
    status: 200,
    body: {
      success: true,
      deleted_count: deletedKeys.length,
      deleted_keys: deletedKeys,
      message: `${deletedKeys.length} license(s) permanently deleted and recorded in deletion history.`,
    },
  };
}

/**
 * POST /api/license/activate (Public API)
 */
export async function handleActivateLicense(request, env, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);

  const licenseKey = sanitizeString(body.license_key || '', 120).toUpperCase();
  const deviceId = sanitizeString(body.device_id || '', 160);
  const deviceName = sanitizeString(body.device_name || '', 120);

  if (!licenseKey || !deviceId) {
    return {
      status: 400,
      body: { success: false, valid: false, error: 'Both license_key and device_id are required.' },
    };
  }

  const license = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?')
    .bind(licenseKey)
    .first();

  if (!license) {
    return {
      status: 404,
      body: { success: false, valid: false, status: 'NOT_FOUND', error: 'License key does not exist.' },
    };
  }

  const now = nowIso();

  if (license.status === 'REVOKED') {
    await recordActivationEvent(env.DB, license.id, license.license_key, deviceId, 'FAILED_STATUS', ip, 'Activation attempted on revoked license');
    return {
      status: 403,
      body: { success: false, valid: false, status: 'REVOKED', error: 'This license key has been revoked.' },
    };
  }

  if (license.status === 'EXPIRED' || (license.expires_at && license.expires_at <= now)) {
    await recordActivationEvent(env.DB, license.id, license.license_key, deviceId, 'FAILED_STATUS', ip, 'Activation attempted on expired license');
    return {
      status: 403,
      body: {
        success: false,
        valid: false,
        status: 'EXPIRED',
        expires_at: license.expires_at,
        error: 'This license key has expired.',
      },
    };
  }

  // Check if device is already activated on this license (prevent duplicate activation)
  const existingDevice = await env.DB.prepare(
    'SELECT * FROM device_activations WHERE license_id = ? AND device_id = ?'
  )
    .bind(license.id, deviceId)
    .first();

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM device_activations WHERE license_id = ?'
  )
    .bind(license.id)
    .first();
  const currentCount = countRow?.cnt || 0;

  if (existingDevice) {
    await env.DB.prepare(
      'UPDATE device_activations SET last_verified_at = ?, ip_address = ?, updated_at = ? WHERE id = ?'
    )
      .bind(now, ip, now, existingDevice.id)
      .run();

    await recordActivationEvent(env.DB, license.id, license.license_key, deviceId, 'VERIFY', ip, 'Device already activated; refreshed verification timestamp');

    return {
      status: 200,
      body: {
        success: true,
        valid: true,
        already_activated: true,
        message: 'Device is already activated for this license.',
        license: {
          license_key: license.license_key,
          product_name: license.product_name,
          status: 'ACTIVE',
          max_devices: license.max_devices,
          current_activations: currentCount,
          expires_at: license.expires_at,
          activated_at: existingDevice.activated_at,
          last_verified_at: now,
        },
      },
    };
  }

  if (currentCount >= license.max_devices) {
    await recordActivationEvent(
      env.DB,
      license.id,
      license.license_key,
      deviceId,
      'FAILED_LIMIT',
      ip,
      `Device limit reached (${currentCount}/${license.max_devices})`
    );
    return {
      status: 403,
      body: {
        success: false,
        valid: false,
        status: license.status,
        max_devices: license.max_devices,
        current_activations: currentCount,
        error: `Maximum device activation limit reached (${currentCount}/${license.max_devices}).`,
      },
    };
  }

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO device_activations (license_id, device_id, device_name, ip_address, activated_at, last_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(license.id, deviceId, deviceName, ip, now, now, now, now),
    env.DB.prepare("UPDATE licenses SET status = 'ACTIVE', updated_at = ? WHERE id = ?").bind(now, license.id),
    env.DB.prepare(
      `INSERT INTO activation_history (license_id, license_key, device_id, event_type, ip_address, details, created_at)
       VALUES (?, ?, ?, 'ACTIVATE', ?, ?, ?)`
    ).bind(license.id, license.license_key, deviceId, ip, deviceName ? `Activated device (${deviceName})` : 'Activated device', now),
  ]);

  return {
    status: 200,
    body: {
      success: true,
      valid: true,
      already_activated: false,
      message: 'License activated successfully.',
      license: {
        license_key: license.license_key,
        product_name: license.product_name,
        status: 'ACTIVE',
        max_devices: license.max_devices,
        current_activations: currentCount + 1,
        expires_at: license.expires_at,
        activated_at: now,
        last_verified_at: now,
      },
    },
  };
}

/**
 * POST /api/license/verify (Public API)
 */
export async function handleVerifyLicense(request, env, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);

  const licenseKey = sanitizeString(body.license_key || '', 120).toUpperCase();
  const deviceId = sanitizeString(body.device_id || '', 160);

  if (!licenseKey) {
    return { status: 400, body: { success: false, valid: false, error: 'license_key is required.' } };
  }

  const license = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?')
    .bind(licenseKey)
    .first();

  if (!license) {
    return {
      status: 404,
      body: { success: false, valid: false, status: 'NOT_FOUND', error: 'License key not found.' },
    };
  }

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM device_activations WHERE license_id = ?'
  )
    .bind(license.id)
    .first();
  const currentActivations = countRow?.cnt || 0;
  const now = nowIso();

  if (license.status === 'REVOKED') {
    return {
      status: 200,
      body: {
        success: true,
        valid: false,
        status: 'REVOKED',
        error: 'License has been revoked.',
        license_key: license.license_key,
      },
    };
  }

  if (license.status === 'EXPIRED' || (license.expires_at && license.expires_at <= now)) {
    return {
      status: 200,
      body: {
        success: true,
        valid: false,
        status: 'EXPIRED',
        error: 'License has expired.',
        license_key: license.license_key,
        expires_at: license.expires_at,
      },
    };
  }

  let deviceRegistered = null;
  if (deviceId) {
    const dev = await env.DB.prepare(
      'SELECT id, activated_at FROM device_activations WHERE license_id = ? AND device_id = ?'
    )
      .bind(license.id, deviceId)
      .first();
    deviceRegistered = Boolean(dev);

    if (dev) {
      await env.DB.prepare(
        'UPDATE device_activations SET last_verified_at = ?, ip_address = ?, updated_at = ? WHERE id = ?'
      )
        .bind(now, ip, now, dev.id)
        .run();
      await recordActivationEvent(env.DB, license.id, license.license_key, deviceId, 'VERIFY', ip, 'Device verified');
    } else {
      return {
        status: 200,
        body: {
          success: true,
          valid: false,
          status: license.status,
          device_registered: false,
          error: 'Device is not activated under this license.',
          license_key: license.license_key,
          max_devices: license.max_devices,
          current_activations: currentActivations,
          expires_at: license.expires_at,
        },
      };
    }
  }

  return {
    status: 200,
    body: {
      success: true,
      valid: true,
      status: license.status,
      device_registered: deviceRegistered,
      license_key: license.license_key,
      product_name: license.product_name,
      max_devices: license.max_devices,
      current_activations: currentActivations,
      expires_at: license.expires_at,
      verified_at: now,
    },
  };
}

/**
 * POST /api/license/deactivate (Public or Admin)
 */
export async function handleDeactivateDevice(request, env, body) {
  await syncExpiredLicenses(env.DB);
  const ip = getClientIp(request);

  const licenseKey = sanitizeString(body.license_key || '', 120).toUpperCase();
  const deviceId = sanitizeString(body.device_id || '', 160);

  if (!licenseKey || !deviceId) {
    return {
      status: 400,
      body: { success: false, error: 'Both license_key and device_id are required.' },
    };
  }

  const license = await env.DB.prepare('SELECT * FROM licenses WHERE license_key = ?')
    .bind(licenseKey)
    .first();

  if (!license) {
    return { status: 404, body: { success: false, error: 'License key not found.' } };
  }

  const dev = await env.DB.prepare(
    'SELECT id FROM device_activations WHERE license_id = ? AND device_id = ?'
  )
    .bind(license.id, deviceId)
    .first();

  if (!dev) {
    return { status: 404, body: { success: false, error: 'Device is not currently activated on this license.' } };
  }

  const now = nowIso();
  await env.DB.prepare('DELETE FROM device_activations WHERE id = ?').bind(dev.id).run();

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM device_activations WHERE license_id = ?'
  )
    .bind(license.id)
    .first();
  const remaining = countRow?.cnt || 0;

  let nextStatus = license.status;
  if (remaining === 0 && license.status === 'ACTIVE') {
    nextStatus = 'UNUSED';
    await env.DB.prepare("UPDATE licenses SET status = 'UNUSED', updated_at = ? WHERE id = ?")
      .bind(now, license.id)
      .run();
  }

  await recordActivationEvent(env.DB, license.id, license.license_key, deviceId, 'DEACTIVATE', ip, 'Device deactivated');

  return {
    status: 200,
    body: {
      success: true,
      message: 'Device deactivated successfully.',
      license_key: license.license_key,
      device_id: deviceId,
      status: nextStatus,
      current_activations: remaining,
      max_devices: license.max_devices,
    },
  };
}

async function findLicenseByIdOrKey(db, id, licenseKey) {
  if (id !== undefined && id !== null && id !== '') {
    const parsed = parseInt(id, 10);
    if (Number.isFinite(parsed)) {
      return await db.prepare('SELECT * FROM licenses WHERE id = ?').bind(parsed).first();
    }
  }
  if (licenseKey) {
    return await db
      .prepare('SELECT * FROM licenses WHERE license_key = ?')
      .bind(sanitizeString(String(licenseKey), 120).toUpperCase())
      .first();
  }
  return null;
}

async function recordActivationEvent(db, licenseId, licenseKey, deviceId, eventType, ip, details) {
  await db
    .prepare(
      `INSERT INTO activation_history (license_id, license_key, device_id, event_type, ip_address, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(licenseId, licenseKey, deviceId, eventType, ip, details, nowIso())
    .run();
}
